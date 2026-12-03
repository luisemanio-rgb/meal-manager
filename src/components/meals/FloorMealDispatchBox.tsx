import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  MessageSquare,
  RefreshCw,
  Send,
  Smartphone,
  Zap,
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

interface AutoDispatchConfig {
  enabled: boolean;
  onSectionChange: boolean;
  scheduleTimeBD: string;
  autoOpenWhatsAppTab: boolean;
  telegramBotToken: string;
  telegramChatId: string;
  callmebotApiKey: string;
  webhookUrl: string;
}

const AUTO_CONFIG_STORAGE_KEY = 'messmeal_auto_dispatch_config';
const LAST_SCHEDULED_DATE_KEY = 'messmeal_auto_dispatch_last_scheduled_date';

const DEFAULT_AUTO_CONFIG: AutoDispatchConfig = {
  enabled: false,
  onSectionChange: true,
  scheduleTimeBD: '10:05',
  autoOpenWhatsAppTab: false,
  telegramBotToken: '',
  telegramChatId: '',
  callmebotApiKey: '',
  webhookUrl: '',
};

function loadAutoConfig(): AutoDispatchConfig {
  try {
    const raw = localStorage.getItem(AUTO_CONFIG_STORAGE_KEY);
    if (!raw) return DEFAULT_AUTO_CONFIG;
    return { ...DEFAULT_AUTO_CONFIG, ...(JSON.parse(raw) as Partial<AutoDispatchConfig>) };
  } catch {
    return DEFAULT_AUTO_CONFIG;
  }
}

function saveAutoConfig(config: AutoDispatchConfig): void {
  try {
    localStorage.setItem(AUTO_CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota/privacy mode errors
  }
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

function getDhakaHHMM(): string {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Dhaka',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date());
  } catch {
    return '';
  }
}

function buildFloorReportMessage(params: {
  selectedDate: string;
  targetDay: 'today' | 'tomorrow';
  formattedTime: string;
  floorRows: FloorRunningSummaryRow[];
  floorMembers: Record<string, FloorRunningMemberRow[]>;
  includeNames: boolean;
}): {
  text: string;
  totalLunch: number;
  totalDinner: number;
  grandTotal: number;
} {
  const {
    selectedDate,
    targetDay,
    formattedTime,
    floorRows,
    floorMembers,
    includeNames,
  } = params;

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

  return {
    text: lines.join('\n'),
    totalLunch,
    totalDinner,
    grandTotal,
  };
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

  const [autoConfig, setAutoConfig] = useState<AutoDispatchConfig>(loadAutoConfig);
  const [showAutoPanel, setShowAutoPanel] = useState(() => loadAutoConfig().enabled);
  const [autoSending, setAutoSending] = useState(false);
  const [autoStatus, setAutoStatus] = useState<{
    tone: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  const lastRefreshSignalRef = useRef(refreshSignal);

  const updateAutoConfig = (patch: Partial<AutoDispatchConfig>) => {
    setAutoConfig((prev) => {
      const next = { ...prev, ...patch };
      saveAutoConfig(next);
      return next;
    });
  };

  const handlePhoneChange = (value: string) => {
    setPhone(value);
    try {
      localStorage.setItem('messmeal_dispatch_phone', value);
    } catch {
      // Ignore storage error
    }
  };

  const reportPayload = useMemo(
    () =>
      buildFloorReportMessage({
        selectedDate,
        targetDay,
        formattedTime,
        floorRows,
        floorMembers,
        includeNames,
      }),
    [selectedDate, targetDay, formattedTime, floorRows, floorMembers, includeNames]
  );

  const messageText = customEditedText ?? reportPayload.text;

  const dispatchAutoChannels = useCallback(
    async (
      overridePayload?: {
        text: string;
        totalLunch: number;
        totalDinner: number;
        grandTotal: number;
        rows: FloorRunningSummaryRow[];
      },
      reason: string = 'manual'
    ) => {
      const payload = overridePayload ?? {
        text: messageText,
        totalLunch: reportPayload.totalLunch,
        totalDinner: reportPayload.totalDinner,
        grandTotal: reportPayload.grandTotal,
        rows: floorRows,
      };

      const token = autoConfig.telegramBotToken.trim();
      const chatId = autoConfig.telegramChatId.trim();
      const cmbKey = autoConfig.callmebotApiKey.trim();
      const waPhone = normalizeWhatsAppPhone(phone);
      const webhook = autoConfig.webhookUrl.trim();

      const hasTelegram = Boolean(token && chatId);
      const hasCallMeBot = Boolean(cmbKey && waPhone);
      const hasWebhook = Boolean(webhook);
      const hasAutoTab = autoConfig.autoOpenWhatsAppTab;

      if (!hasTelegram && !hasCallMeBot && !hasWebhook && !hasAutoTab) {
        setAutoStatus({
          tone: 'error',
          text: 'No auto-send channel configured yet. Open Auto-Send Settings and add Telegram, CallMeBot WhatsApp API key, Webhook URL, or enable Auto-Open WhatsApp Tab.',
        });
        return;
      }

      setAutoSending(true);
      const sentVia: string[] = [];
      const errors: string[] = [];

      try {
        if (hasTelegram) {
          try {
            const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                chat_id: chatId,
                text: payload.text,
              }),
            });
            if (!res.ok) {
              const errBody = await res.text().catch(() => '');
              errors.push(`Telegram HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 80)}` : ''}`);
            } else {
              sentVia.push('Telegram');
            }
          } catch (err) {
            errors.push(`Telegram: ${err instanceof Error ? err.message : 'network error'}`);
          }
        }

        if (hasCallMeBot) {
          try {
            const cmbUrl = `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(
              waPhone
            )}&text=${encodeURIComponent(payload.text)}&apikey=${encodeURIComponent(cmbKey)}`;
            await fetch(cmbUrl, { mode: 'no-cors' });
            sentVia.push('WhatsApp (CallMeBot)');
          } catch (err) {
            errors.push(`CallMeBot: ${err instanceof Error ? err.message : 'network error'}`);
          }
        }

        if (hasWebhook) {
          try {
            const res = await fetch(webhook, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                event: 'floor_meal_report',
                trigger: reason,
                date: selectedDate,
                targetDay,
                timeBD: formattedTime,
                message: payload.text,
                totalLunch: payload.totalLunch,
                totalDinner: payload.totalDinner,
                grandTotal: payload.grandTotal,
                floors: payload.rows,
              }),
            });
            if (!res.ok) {
              errors.push(`Webhook HTTP ${res.status}`);
            } else {
              sentVia.push('Webhook');
            }
          } catch (err) {
            errors.push(`Webhook: ${err instanceof Error ? err.message : 'network error'}`);
          }
        }

        if (hasAutoTab) {
          const encoded = encodeURIComponent(payload.text);
          const url = waPhone
            ? `https://wa.me/${waPhone}?text=${encoded}`
            : `https://wa.me/?text=${encoded}`;
          window.open(url, '_blank', 'noopener,noreferrer');
          sentVia.push('WhatsApp Tab');
        }

        const timeStamp = getDhakaHHMM() || formattedTime;
        if (sentVia.length > 0 && errors.length === 0) {
          setAutoStatus({
            tone: 'success',
            text: `Auto-sent (${reason}) at ${timeStamp} BD via ${sentVia.join(' + ')}.`,
          });
        } else if (sentVia.length > 0 && errors.length > 0) {
          setAutoStatus({
            tone: 'info',
            text: `Partial auto-send (${sentVia.join(' + ')}); failed: ${errors.join('; ')}.`,
          });
        } else {
          setAutoStatus({
            tone: 'error',
            text: `Auto-send failed: ${errors.join('; ')}`,
          });
        }
      } finally {
        setAutoSending(false);
      }
    },
    [
      autoConfig.autoOpenWhatsAppTab,
      autoConfig.callmebotApiKey,
      autoConfig.telegramBotToken,
      autoConfig.telegramChatId,
      autoConfig.webhookUrl,
      floorRows,
      formattedTime,
      messageText,
      phone,
      reportPayload.grandTotal,
      reportPayload.totalDinner,
      reportPayload.totalLunch,
      selectedDate,
      targetDay,
    ]
  );

  const loadFloorReport = useCallback(
    async (options?: { triggerReason?: string }) => {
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
        const nextMembers = Object.fromEntries(memberEntries);
        setFloorMembers(nextMembers);
        setCustomEditedText(null);

        if (options?.triggerReason) {
          const fresh = buildFloorReportMessage({
            selectedDate,
            targetDay,
            formattedTime,
            floorRows: summary,
            floorMembers: nextMembers,
            includeNames,
          });
          await dispatchAutoChannels(
            {
              text: fresh.text,
              totalLunch: fresh.totalLunch,
              totalDinner: fresh.totalDinner,
              grandTotal: fresh.grandTotal,
              rows: summary,
            },
            options.triggerReason
          );
        }
      } catch {
        // Keep previous report if transient error occurs
      } finally {
        setLoading(false);
      }
    },
    [dispatchAutoChannels, formattedTime, includeNames, selectedDate, targetDay]
  );

  useEffect(() => {
    const isSignalIncrement = refreshSignal > lastRefreshSignalRef.current;
    lastRefreshSignalRef.current = refreshSignal;
    const shouldAutoTrigger =
      isSignalIncrement && autoConfig.enabled && autoConfig.onSectionChange;

    void loadFloorReport(
      shouldAutoTrigger ? { triggerReason: 'Section E change' } : undefined
    );
  }, [
    autoConfig.enabled,
    autoConfig.onSectionChange,
    loadFloorReport,
    refreshSignal,
  ]);

  // Scheduled daily auto-send check in Asia/Dhaka time (fires once per date while tab is open)
  useEffect(() => {
    if (!autoConfig.enabled || !autoConfig.scheduleTimeBD.trim()) return;

    const checkSchedule = () => {
      const nowHHMM = getDhakaHHMM();
      if (!nowHHMM || nowHHMM !== autoConfig.scheduleTimeBD.trim()) return;
      try {
        const alreadySentDate = localStorage.getItem(LAST_SCHEDULED_DATE_KEY);
        if (alreadySentDate === selectedDate) return;
        localStorage.setItem(LAST_SCHEDULED_DATE_KEY, selectedDate);
      } catch {
        // Proceed if storage unavailable
      }
      void loadFloorReport({ triggerReason: `Scheduled ${nowHHMM} BD` });
    };

    checkSchedule();
    const timer = window.setInterval(checkSchedule, 30000);
    return () => window.clearInterval(timer);
  }, [autoConfig.enabled, autoConfig.scheduleTimeBD, loadFloorReport, selectedDate]);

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
            See how many meals each floor will eat and send directly to the cook/manager via WhatsApp, SMS, or Auto-Send.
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

      {/* Auto-Send Collapsible Control Bar */}
      <div className="rounded-xl border border-emerald-200 bg-white p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-900">
              <input
                type="checkbox"
                checked={autoConfig.enabled}
                onChange={(e) => {
                  const checked = e.target.checked;
                  updateAutoConfig({ enabled: checked });
                  if (checked) setShowAutoPanel(true);
                }}
                className="h-4 w-4 rounded border-input text-emerald-600"
              />
              <Zap className="h-3.5 w-3.5 text-amber-500" />
              Enable Auto-Send
            </label>
            <Badge variant={autoConfig.enabled ? 'success' : 'secondary'} className="text-[10px]">
              {autoConfig.enabled ? 'AUTO ON' : 'AUTO OFF'}
            </Badge>
          </div>

          <button
            type="button"
            onClick={() => setShowAutoPanel((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
          >
            <Bot className="h-3.5 w-3.5" />
            Auto-Send Settings
            {showAutoPanel ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {showAutoPanel && (
          <div className="mt-3 space-y-3 border-t border-slate-100 pt-3">
            <div className="flex flex-wrap gap-4 text-xs">
              <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={autoConfig.onSectionChange}
                  onChange={(e) => updateAutoConfig({ onSectionChange: e.target.checked })}
                  className="h-4 w-4 rounded border-input text-emerald-600"
                />
                Auto-send whenever Section E updates (Open/Close/Bulk/Correction)
              </label>

              <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={autoConfig.autoOpenWhatsAppTab}
                  onChange={(e) => updateAutoConfig({ autoOpenWhatsAppTab: e.target.checked })}
                  className="h-4 w-4 rounded border-input text-emerald-600"
                />
                Auto-open WhatsApp tab (no API needed)
              </label>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="auto-schedule-bd" className="text-xs">
                  Daily Auto-Send Time (BD HH:mm, optional)
                </Label>
                <Input
                  id="auto-schedule-bd"
                  type="time"
                  value={autoConfig.scheduleTimeBD}
                  onChange={(e) => updateAutoConfig({ scheduleTimeBD: e.target.value })}
                  className="bg-white"
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="auto-callmebot-key" className="text-xs">
                  CallMeBot WhatsApp API Key (free silent WhatsApp)
                </Label>
                <Input
                  id="auto-callmebot-key"
                  type="password"
                  value={autoConfig.callmebotApiKey}
                  onChange={(e) => updateAutoConfig({ callmebotApiKey: e.target.value })}
                  placeholder="Optional: uses Cook Phone above"
                  className="bg-white"
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="auto-telegram-token" className="text-xs">
                  Telegram Bot Token (free silent push)
                </Label>
                <Input
                  id="auto-telegram-token"
                  type="password"
                  value={autoConfig.telegramBotToken}
                  onChange={(e) => updateAutoConfig({ telegramBotToken: e.target.value })}
                  placeholder="123456:ABC-DEF..."
                  className="bg-white"
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="auto-telegram-chat" className="text-xs">
                  Telegram Chat / Group ID
                </Label>
                <Input
                  id="auto-telegram-chat"
                  type="text"
                  value={autoConfig.telegramChatId}
                  onChange={(e) => updateAutoConfig({ telegramChatId: e.target.value })}
                  placeholder="e.g. -1001234567890 or 987654321"
                  className="bg-white"
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label htmlFor="auto-webhook-url" className="text-xs">
                Custom Webhook URL (Make / Zapier / n8n / Twilio bridge)
              </Label>
              <Input
                id="auto-webhook-url"
                type="url"
                value={autoConfig.webhookUrl}
                onChange={(e) => updateAutoConfig({ webhookUrl: e.target.value })}
                placeholder="https://hook.eu2.make.com/..."
                className="bg-white"
              />
            </div>

            <p className="text-[11px] text-slate-500">
              Free silent delivery works via Telegram Bot, CallMeBot WhatsApp API (message +34 644 51 95 23 &quot;I allow callmebot to send me messages&quot; once to get key), or Webhook. For 24/7 closed-browser sending, set matching GitHub Secrets for the daily GitHub Action.
            </p>
          </div>
        )}

        {autoStatus && (
          <p
            className={`mt-2 rounded-lg px-2.5 py-1.5 text-xs ${
              autoStatus.tone === 'success'
                ? 'bg-emerald-50 text-emerald-700'
                : autoStatus.tone === 'error'
                  ? 'bg-red-50 text-red-700'
                  : 'bg-amber-50 text-amber-800'
            }`}
          >
            {autoStatus.text}
          </p>
        )}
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

      {/* Action Buttons: Send Auto Report, WhatsApp, SMS, Copy */}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          disabled={autoSending}
          onClick={() => void dispatchAutoChannels(undefined, 'manual test')}
          className="gap-1.5 bg-amber-600 text-white hover:bg-amber-700"
        >
          <Zap className="h-3.5 w-3.5" />
          {autoSending ? 'Auto-Sending...' : 'Send Auto Report Now'}
        </Button>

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
