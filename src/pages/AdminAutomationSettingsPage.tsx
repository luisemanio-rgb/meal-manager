import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Clock,
  Globe,
  Loader2,
  Lock,
  RotateCcw,
  Save,
  ShieldAlert,
  Unlock,
  UserCog,
} from 'lucide-react';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { FloorMealDispatchBox } from '@/components/meals/FloorMealDispatchBox';
import { useAuth } from '@/contexts/AuthContext';
import {
  DEFAULT_AUTOMATION_SETTINGS,
  evaluateMealSchedule,
} from '@/lib/mealSchedule';
import {
  adminBulkSetTodayMeals,
  adminSetMemberMeal,
  fetchAllProfiles,
  fetchAutomationSettings,
  fetchDailyMealSheet,
  updateAutomationSettings,
} from '@/services/mealApi';
import type {
  ManualOverrideMode,
  MealAutomationSettings,
  MealSession,
  MealStatus,
  Profile,
} from '@/types/database';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';

export const AdminAutomationSettingsPage: React.FC = () => {
  const { profile } = useAuth();
  const [settings, setSettings] = useState<MealAutomationSettings>(DEFAULT_AUTOMATION_SETTINGS);
  const [members, setMembers] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Editable form fields
  const [automationEnabled, setAutomationEnabled] = useState(true);
  const [resetTime, setResetTime] = useState('00:00');
  const [activationTime, setActivationTime] = useState('10:00');
  const [timezone, setTimezone] = useState('Asia/Dhaka');
  const [manualOverride, setManualOverride] = useState<ManualOverrideMode>('none');
  const [todayOnlyOverride, setTodayOnlyOverride] = useState(true);

  // Individual member meal correction
  const [corrMemberId, setCorrMemberId] = useState('');
  const [corrDate, setCorrDate] = useState(
    () => evaluateMealSchedule(DEFAULT_AUTOMATION_SETTINGS).localDate
  );
  const [corrSession, setCorrSession] = useState<MealSession>('lunch');
  const [corrStatus, setCorrStatus] = useState<MealStatus>('ON');
  const [corrNote, setCorrNote] = useState('');
  const [savingCorrection, setSavingCorrection] = useState(false);
  const [reportRefreshSignal, setReportRefreshSignal] = useState(0);

  // Snapshot for reverting bulk Today's Meal Status changes
  interface BulkSnapshot {
    mealDate: string;
    session: MealSession;
    appliedStatus: MealStatus;
    previousRows: Array<{ member_id: string; status: MealStatus }>;
  }
  const [lastBulkSnapshot, setLastBulkSnapshot] = useState<BulkSnapshot | null>(() => {
    try {
      const raw = sessionStorage.getItem('messmeal_last_bulk_snapshot');
      return raw ? (JSON.parse(raw) as BulkSnapshot) : null;
    } catch {
      return null;
    }
  });

  const loadSettings = useCallback(async () => {
    setLoading(true);
    try {
      const [cfg, profs] = await Promise.all([fetchAutomationSettings(), fetchAllProfiles()]);
      setSettings(cfg);
      setAutomationEnabled(cfg.automation_enabled);
      setResetTime(cfg.reset_time.slice(0, 5));
      setActivationTime(cfg.activation_time.slice(0, 5));
      setTimezone(cfg.timezone);
      setManualOverride(cfg.manual_override);
      setTodayOnlyOverride(cfg.override_date !== null);
      setMembers(profs.filter((p) => p.is_active));
      if (!corrMemberId && profs.length > 0) {
        setCorrMemberId(profs[0].id);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load automation settings.');
    } finally {
      setLoading(false);
    }
  }, [corrMemberId]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const liveSchedule = useMemo(
    () =>
      evaluateMealSchedule(
        {
          ...settings,
          automation_enabled: automationEnabled,
          reset_time: `${resetTime}:00`,
          activation_time: `${activationTime}:00`,
          timezone,
          manual_override: manualOverride,
          override_date:
            manualOverride !== 'none' && todayOnlyOverride
              ? evaluateMealSchedule({ ...settings, timezone }).localDate
              : null,
        },
        new Date()
      ),
    [settings, automationEnabled, resetTime, activationTime, timezone, manualOverride, todayOnlyOverride]
  );

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setSaving(true);
    try {
      const localDate = evaluateMealSchedule({ ...settings, timezone }).localDate;
      const updated = await updateAutomationSettings(
        {
          automation_enabled: automationEnabled,
          reset_time: `${resetTime}:00`,
          activation_time: `${activationTime}:00`,
          timezone,
          manual_override: manualOverride,
          override_date: manualOverride !== 'none' && todayOnlyOverride ? localDate : null,
        },
        profile.id
      );
      setSettings(updated);
      setSuccessMsg('Meal automation settings saved and applied to all users.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleQuickOverride = async (mode: ManualOverrideMode) => {
    if (!profile) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setSaving(true);
    try {
      const localDate = evaluateMealSchedule({ ...settings, timezone }).localDate;
      const updated = await updateAutomationSettings(
        {
          manual_override: mode,
          override_date: mode !== 'none' && todayOnlyOverride ? localDate : null,
        },
        profile.id
      );
      setSettings(updated);
      setManualOverride(updated.manual_override);
      setReportRefreshSignal((v) => v + 1);
      const label =
        mode === 'force_open'
          ? 'Meal selection manually OPENED.'
          : mode === 'force_closed'
            ? 'Meal selection manually CLOSED.'
            : 'Returned to automatic schedule.';
      setSuccessMsg(label);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Override failed.');
    } finally {
      setSaving(false);
    }
  };

  const handleCorrectMemberMeal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!corrMemberId) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setSavingCorrection(true);
    try {
      await adminSetMemberMeal({
        memberId: corrMemberId,
        mealDate: corrDate,
        session: corrSession,
        status: corrStatus,
        note: corrNote || 'Admin correction from Meal Automation settings',
      });
      const memberName = members.find((m) => m.id === corrMemberId)?.full_name ?? 'Member';
      setSuccessMsg(
        `Corrected ${memberName}'s ${corrSession} on ${corrDate} to ${corrStatus}.`
      );
      setCorrNote('');
      setReportRefreshSignal((v) => v + 1);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Correction failed.');
    } finally {
      setSavingCorrection(false);
    }
  };

  const handleBulkToday = async (session: MealSession, status: MealStatus) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setSaving(true);
    try {
      const targetDate = liveSchedule.localDate;
      const currentSheet = await fetchDailyMealSheet(targetDate);
      const snapshot: BulkSnapshot = {
        mealDate: targetDate,
        session,
        appliedStatus: status,
        previousRows: currentSheet.map((row) => ({
          member_id: row.member_id,
          status: session === 'lunch' ? row.lunch_status : row.dinner_status,
        })),
      };

      const count = await adminBulkSetTodayMeals({
        session,
        status,
        note: 'Admin schedule override',
      });

      setLastBulkSnapshot(snapshot);
      try {
        sessionStorage.setItem('messmeal_last_bulk_snapshot', JSON.stringify(snapshot));
      } catch {
        // Ignore storage quota errors
      }
      setSuccessMsg(
        `Updated today's ${session} to ${status} for ${count} active members. Click Reset if you want to undo this change.`
      );
      setReportRefreshSignal((v) => v + 1);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Bulk meal change failed.');
    } finally {
      setSaving(false);
    }
  };

  const handleResetLastBulk = async () => {
    if (!lastBulkSnapshot) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setSaving(true);
    try {
      await Promise.all(
        lastBulkSnapshot.previousRows.map((prev) =>
          adminSetMemberMeal({
            memberId: prev.member_id,
            mealDate: lastBulkSnapshot.mealDate,
            session: lastBulkSnapshot.session,
            status: prev.status,
            note: `Reset bulk ${lastBulkSnapshot.session} override to previous state`,
          })
        )
      );
      const restoredSession = lastBulkSnapshot.session;
      const restoredCount = lastBulkSnapshot.previousRows.length;
      setLastBulkSnapshot(null);
      try {
        sessionStorage.removeItem('messmeal_last_bulk_snapshot');
      } catch {
        // Ignore
      }
      setSuccessMsg(
        `Reset complete: restored today's ${restoredSession} for ${restoredCount} member(s) back to their previous status.`
      );
      setReportRefreshSignal((v) => v + 1);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to reset bulk meal change.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <DashboardLayout>
      <div className="mx-auto max-w-4xl space-y-6">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-primary">
            Admin Panel → Settings → Meal Automation
          </p>
          <h1 className="text-2xl font-bold tracking-tight">Meal Automation & Schedule Control</h1>
          <p className="text-sm text-muted-foreground">
            Configure daily midnight reset, activation time, Bangladesh timezone, and manual
            overrides.
          </p>
        </div>

        {/* Clear Automation Status Overview */}
        <Card className="overflow-hidden border-0 bg-gradient-to-br from-[#081A33] via-[#0B1F3A] to-[#0f2b54] text-white shadow-lg shadow-[#081A33]/15">
          <CardHeader className="pb-3">
            <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base text-white">
              <span className="flex items-center gap-2">
                <CalendarClock className="h-5 w-5 text-[#14B88A]" />
                Current Automation Status
              </span>
              <Badge
                variant={liveSchedule.isOpen ? 'success' : 'warning'}
                className={
                  liveSchedule.isOpen
                    ? 'border border-emerald-400/30 bg-emerald-400/20 text-emerald-100'
                    : 'border border-amber-300/50 bg-amber-300/95 text-amber-950'
                }
              >
                {liveSchedule.statusMessage}
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-white/10 bg-white/[0.06] p-3">
              <p className="text-xs text-slate-300">Automatic Scheduling</p>
              <p className="mt-1 font-bold text-white">
                {automationEnabled ? 'ON' : 'OFF'}
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[0.06] p-3">
              <p className="text-xs text-slate-300">Daily Reset</p>
              <p className="mt-1 font-bold text-white tabular-nums">{liveSchedule.resetTimeLabel}</p>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[0.06] p-3">
              <p className="text-xs text-slate-300">Meal Selection Opens</p>
              <p className="mt-1 font-bold text-white tabular-nums">{liveSchedule.activationTimeLabel}</p>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[0.06] p-3">
              <p className="text-xs text-slate-300">Timezone</p>
              <p className="mt-1 font-bold text-white">{liveSchedule.timezoneLabel}</p>
            </div>
          </CardContent>
        </Card>

        {errorMsg && <Alert variant="destructive">{errorMsg}</Alert>}
        {successMsg && (
          <Alert variant="success" className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{successMsg}</span>
          </Alert>
        )}

        {/* Settings Form (Sections A, B, C, D) */}
        <Card>
          <CardHeader>
            <CardTitle>Schedule Configuration</CardTitle>
            <CardDescription>
              All changes are stored in PostgreSQL and enforced server-side for every device.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading settings...
              </div>
            ) : (
              <form onSubmit={handleSaveSettings} className="space-y-6">
                {/* A. Enable / Disable Automatic Scheduling */}
                <div className="flex items-center justify-between rounded-xl border p-4">
                  <div className="space-y-1 pr-4">
                    <Label htmlFor="auto-switch" className="text-base font-semibold">
                      A. Enable / Disable Automatic Scheduling
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      {automationEnabled
                        ? 'ON: Automatic midnight reset is active and meal selection opens at the configured activation time.'
                        : 'OFF: Time-based restrictions are disabled. Admin manually controls meal availability.'}
                    </p>
                  </div>
                  <Switch
                    id="auto-switch"
                    checked={automationEnabled}
                    onCheckedChange={setAutomationEnabled}
                  />
                </div>

                {/* B, C, D: Reset Time, Activation Time, Timezone */}
                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="reset-time" className="flex items-center gap-1.5">
                      <Clock className="h-4 w-4 text-muted-foreground" />
                      B. Daily Reset Time
                    </Label>
                    <Input
                      id="reset-time"
                      type="time"
                      required
                      value={resetTime}
                      onChange={(e) => setResetTime(e.target.value)}
                    />
                    <p className="text-xs text-muted-foreground">Default: 12:00 AM (00:00)</p>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="activation-time" className="flex items-center gap-1.5">
                      <Clock className="h-4 w-4 text-muted-foreground" />
                      C. Activation Time
                    </Label>
                    <Input
                      id="activation-time"
                      type="time"
                      required
                      value={activationTime}
                      onChange={(e) => setActivationTime(e.target.value)}
                    />
                    <p className="text-xs text-muted-foreground">Default: 10:00 AM (10:00)</p>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="tz-select" className="flex items-center gap-1.5">
                      <Globe className="h-4 w-4 text-muted-foreground" />
                      D. Timezone
                    </Label>
                    <select
                      id="tz-select"
                      className="flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
                      value={timezone}
                      onChange={(e) => setTimezone(e.target.value)}
                    >
                      <option value="Asia/Dhaka">Asia/Dhaka (Bangladesh UTC+06:00)</option>
                      <option value="UTC">UTC</option>
                    </select>
                    <p className="text-xs text-muted-foreground">Default: Asia/Dhaka</p>
                  </div>
                </div>

                <Button type="submit" disabled={saving} className="gap-2">
                  {saving ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4" />
                  )}
                  Save Automation Schedule
                </Button>
              </form>
            )}
          </CardContent>
        </Card>

        {/* E. Manual Override Controls */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldAlert className="h-5 w-5 text-primary" />
              E. Manual Override & Today&apos;s Meal Controls
            </CardTitle>
            <CardDescription>
              Temporarily open or close meal selection, change today&apos;s status, or correct a
              member&apos;s meal.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <input
                  id="today-only-override"
                  type="checkbox"
                  checked={todayOnlyOverride}
                  onChange={(e) => setTodayOnlyOverride(e.target.checked)}
                  className="h-4 w-4 rounded border-input text-primary"
                />
                <Label htmlFor="today-only-override" className="text-sm font-normal">
                  Temporary override for today only ({liveSchedule.localDate}) — automatically
                  resumes normal schedule tomorrow
                </Label>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant={manualOverride === 'none' ? 'default' : 'outline'}
                  disabled={saving}
                  onClick={() => void handleQuickOverride('none')}
                >
                  Follow Automatic Schedule
                </Button>
                <Button
                  type="button"
                  variant={manualOverride === 'force_open' ? 'default' : 'outline'}
                  disabled={saving}
                  onClick={() => void handleQuickOverride('force_open')}
                  className="gap-1.5"
                >
                  <Unlock className="h-4 w-4" />
                  Open Selection Manually
                </Button>
                <Button
                  type="button"
                  variant={manualOverride === 'force_closed' ? 'destructive' : 'outline'}
                  disabled={saving}
                  onClick={() => void handleQuickOverride('force_closed')}
                  className="gap-1.5"
                >
                  <Lock className="h-4 w-4" />
                  Close Selection Manually
                </Button>
              </div>
            </div>

            {/* Bulk Today's Meal Status */}
            <div className="rounded-xl border bg-muted/30 p-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-semibold">Change Today&apos;s Meal Status (All Members)</h4>
                {lastBulkSnapshot && (
                  <span className="text-xs font-medium text-amber-700">
                    Undo available for bulk {lastBulkSnapshot.session} → {lastBulkSnapshot.appliedStatus}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={saving}
                  onClick={() => void handleBulkToday('lunch', 'ON')}
                >
                  Set Today&apos;s Lunch ON
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={saving}
                  onClick={() => void handleBulkToday('lunch', 'OFF')}
                >
                  Set Today&apos;s Lunch OFF
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={saving}
                  onClick={() => void handleBulkToday('dinner', 'ON')}
                >
                  Set Today&apos;s Dinner ON
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={saving}
                  onClick={() => void handleBulkToday('dinner', 'OFF')}
                >
                  Set Today&apos;s Dinner OFF
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={lastBulkSnapshot ? 'default' : 'outline'}
                  disabled={saving || !lastBulkSnapshot}
                  onClick={() => void handleResetLastBulk()}
                  className={
                    lastBulkSnapshot
                      ? 'gap-1.5 bg-amber-600 text-white hover:bg-amber-700'
                      : 'gap-1.5 opacity-60'
                  }
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset Last Bulk Change
                </Button>
              </div>
            </div>

            {/* Individual Member Correction */}
            <form onSubmit={handleCorrectMemberMeal} className="space-y-3 rounded-xl border p-4">
              <h4 className="flex items-center gap-2 text-sm font-semibold">
                <UserCog className="h-4 w-4 text-primary" />
                Correct Individual Member&apos;s Meal Selection
              </h4>
              <div className="grid gap-3 sm:grid-cols-4">
                <div className="space-y-1">
                  <Label htmlFor="corr-member">Member</Label>
                  <select
                    id="corr-member"
                    className="flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
                    value={corrMemberId}
                    onChange={(e) => setCorrMemberId(e.target.value)}
                  >
                    {members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.full_name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="corr-date">Meal Date</Label>
                  <Input
                    id="corr-date"
                    type="date"
                    required
                    value={corrDate}
                    onChange={(e) => setCorrDate(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="corr-session">Session</Label>
                  <select
                    id="corr-session"
                    className="flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
                    value={corrSession}
                    onChange={(e) => setCorrSession(e.target.value as MealSession)}
                  >
                    <option value="lunch">Lunch</option>
                    <option value="dinner">Dinner</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="corr-status">Status</Label>
                  <select
                    id="corr-status"
                    className="flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
                    value={corrStatus}
                    onChange={(e) => setCorrStatus(e.target.value as MealStatus)}
                  >
                    <option value="ON">ON</option>
                    <option value="OFF">OFF</option>
                  </select>
                </div>
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex-1 space-y-1">
                  <Label htmlFor="corr-note">Reason / Note (optional)</Label>
                  <Input
                    id="corr-note"
                    placeholder="e.g. Member requested late update by phone"
                    value={corrNote}
                    onChange={(e) => setCorrNote(e.target.value)}
                  />
                </div>
                <Button type="submit" disabled={savingCorrection}>
                  {savingCorrection ? 'Saving...' : 'Apply Member Correction'}
                </Button>
              </div>
            </form>

            {/* Floor-Wise Meal Count Report (WhatsApp / SMS) */}
            <FloorMealDispatchBox
              todayDate={liveSchedule.localDate}
              formattedTime={liveSchedule.formattedTime}
              refreshSignal={reportRefreshSignal}
            />
          </CardContent>
        </Card>
      </div>
    </DashboardLayout>
  );
};
