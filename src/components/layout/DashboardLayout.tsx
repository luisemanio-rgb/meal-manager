import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  CalendarDays,
  Clock,
  CreditCard,
  LayoutDashboard,
  LogOut,
  Menu,
  Phone,
  Settings,
  ShieldCheck,
  User,
  UserCheck,
  Users,
  UtensilsCrossed,
  X,
  History,
  MapPin,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { LowBalanceWarningPopup } from '@/components/meals/LowBalanceWarningPopup';
import { getZonedDateParts } from '@/lib/mealSchedule';
import { isSupabaseConfigured } from '@/lib/supabase';
import { fetchMessManagerContact } from '@/services/mealApi';
import type { MessManagerContact } from '@/types/database';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface NavItem {
  label: string;
  to: string;
  icon: React.ComponentType<{ className?: string }>;
}

export const DashboardLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { profile, signOut } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [dhakaClock, setDhakaClock] = useState(() => getZonedDateParts(new Date(), 'Asia/Dhaka'));
  const [manager, setManager] = useState<MessManagerContact | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setDhakaClock(getZonedDateParts(new Date(), 'Asia/Dhaka'));
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured || typeof fetchMessManagerContact !== 'function') return;
    let active = true;
    fetchMessManagerContact()
      .then((res) => {
        if (active) setManager(res);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  if (!profile) return null;

  const navItems: NavItem[] = [];

  if (profile.role === 'admin') {
    navItems.push(
      { label: 'Live Meal Monitor', to: '/admin', icon: LayoutDashboard },
      { label: "Today's Running", to: '/overview', icon: Users },
      { label: 'Monthly Meal Grid', to: '/admin/meal-grid', icon: CalendarDays },
      { label: 'Financials & Settlement', to: '/admin/financials', icon: CreditCard },
      { label: 'Members & Roles', to: '/admin/members', icon: Users },
      { label: 'Meal Automation', to: '/admin/settings/automation', icon: Settings },
      { label: 'My Meal Control', to: '/member', icon: UtensilsCrossed },
      { label: 'Account & Security', to: '/profile', icon: ShieldCheck }
    );
  } else if (profile.role === 'accountant') {
    navItems.push(
      { label: 'Financial Dashboard', to: '/accountant', icon: CreditCard },
      { label: "Today's Running", to: '/overview', icon: Users },
      { label: 'My Meal Control', to: '/member', icon: UtensilsCrossed },
      { label: 'My History', to: '/member/history', icon: History },
      { label: 'Account & Security', to: '/profile', icon: ShieldCheck }
    );
  } else {
    navItems.push(
      { label: "Today's Meals", to: '/member', icon: UtensilsCrossed },
      { label: "Today's Running", to: '/overview', icon: Users },
      { label: 'History & Deposits', to: '/member/history', icon: History },
      { label: 'Account & Security', to: '/profile', icon: UserCheck }
    );
  }

  const handleLogout = async () => {
    await signOut();
    navigate('/login');
  };

  const roleBadgeVariant =
    profile.role === 'admin'
      ? 'default'
      : profile.role === 'accountant'
        ? 'warning'
        : 'secondary';

  return (
    <div className="min-h-screen bg-[#F3F6FC] text-[#172B4D] lg:flex">
      <LowBalanceWarningPopup memberId={profile.id} />

      {/* Desktop Full-Height Dark Navy Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col justify-between bg-gradient-to-b from-[#081A33] via-[#0B1F3A] to-[#081A33] text-slate-200 shadow-xl shadow-[#081A33]/20 lg:sticky lg:top-0 lg:flex lg:h-screen lg:overflow-y-auto">
        <div className="p-4">
          {/* Sidebar Brand Header */}
          <Link
            to={navItems[0]?.to || '/member'}
            className="mb-6 flex items-center gap-3 rounded-xl px-2 py-1.5 transition-opacity hover:opacity-95"
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#2563EB] text-white shadow-lg shadow-blue-600/35">
              <UtensilsCrossed className="h-5 w-5" />
            </div>
            <div>
              <span className="block text-lg font-bold tracking-tight text-white">MessMeal</span>
              <span className="block text-[11px] font-medium text-blue-200/75">
                Meal &amp; Account Ledger
              </span>
            </div>
          </Link>

          <div className="mb-2.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400/85">
            Navigation
          </div>
          <nav className="space-y-1.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = location.pathname === item.to;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={cn(
                    'flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-all',
                    active
                      ? 'bg-[#2563EB] text-white shadow-lg shadow-blue-600/35'
                      : 'text-slate-300 hover:bg-white/10 hover:text-white'
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="mt-auto space-y-4 p-4 pt-2">
          {manager && (
            <div className="rounded-2xl border border-white/10 bg-white/[0.06] p-3.5 backdrop-blur-sm">
              <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-blue-300">
                Mess Manager
              </p>
              <div className="flex items-center gap-2.5">
                {manager.avatar_url ? (
                  <img
                    src={manager.avatar_url}
                    alt={manager.full_name}
                    className="h-10 w-10 shrink-0 rounded-full border border-white/20 object-cover"
                  />
                ) : (
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-600 text-xs font-bold text-white">
                    {manager.full_name.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-white">{manager.full_name}</div>
                  {manager.room_number && (
                    <div className="flex items-center gap-1 truncate text-[11px] text-slate-300/80">
                      <MapPin className="h-3 w-3 shrink-0" />
                      <span className="truncate">{manager.room_number}</span>
                    </div>
                  )}
                </div>
              </div>
              {manager.phone && (
                <a
                  href={`tel:${manager.phone}`}
                  className="mt-2.5 flex items-center gap-1.5 rounded-lg bg-blue-600/25 px-2.5 py-1.5 text-xs font-medium text-blue-200 transition-colors hover:bg-blue-600/40 hover:text-white"
                >
                  <Phone className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{manager.phone}</span>
                </a>
              )}
            </div>
          )}

          {/* Subtle Decorative Tagline */}
          <div className="relative overflow-hidden rounded-2xl border border-white/5 bg-white/[0.03] px-4 py-4 text-center">
            <svg
              viewBox="0 0 64 40"
              className="mx-auto mb-1.5 h-8 w-12 text-blue-300/45"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M32 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM12 28c0-10.5 9-18 20-18s20 7.5 20 18H12Zm-4 4h48"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <p className="text-xs font-semibold italic leading-snug tracking-wide text-slate-200/85">
              Good Food
              <br />
              Good Mood
            </p>
            <div className="mx-auto mt-2 h-0.5 w-14 rounded-full bg-gradient-to-r from-transparent via-amber-400/70 to-transparent" />
          </div>
        </div>
      </aside>

      {/* Right Column: Sticky Topbar + Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 shadow-xs backdrop-blur-md">
          <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
            <div className="flex items-center gap-3 lg:hidden">
              <button
                type="button"
                onClick={() => setMobileOpen((v) => !v)}
                className="rounded-xl p-2 text-slate-600 hover:bg-slate-100"
                aria-label="Toggle navigation"
              >
                {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
              </button>
              <Link to={navItems[0]?.to || '/member'} className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white shadow-md shadow-blue-600/25">
                  <UtensilsCrossed className="h-4 w-4" />
                </div>
                <div>
                  <span className="text-base font-bold tracking-tight text-slate-900">
                    MessMeal
                  </span>
                  <span className="hidden text-xs font-medium text-slate-500 sm:block">
                    Meal &amp; Account Ledger
                  </span>
                </div>
              </Link>
            </div>

            <div className="hidden items-center gap-2 rounded-full border border-slate-200/90 bg-slate-50/90 px-3.5 py-1.5 text-xs font-medium text-slate-700 md:flex lg:ml-auto">
              <Clock className="h-3.5 w-3.5 text-blue-600" />
              <span>
                BD Time: <strong className="font-semibold text-slate-900">{dhakaClock.formattedTime}</strong> (
                {dhakaClock.localDate})
              </span>
            </div>

            <div className="ml-auto flex items-center gap-2.5 sm:gap-3 lg:ml-0">
              <div className="flex items-center gap-2.5 rounded-full border border-slate-200/80 bg-slate-50/70 py-1 pl-1.5 pr-2.5 sm:pr-3">
                {profile.avatar_url ? (
                  <img
                    src={profile.avatar_url}
                    alt={profile.full_name}
                    className="h-8 w-8 shrink-0 rounded-full border border-slate-200 object-cover"
                  />
                ) : (
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-blue-600 text-white shadow-xs">
                    <User className="h-4 w-4" />
                  </div>
                )}
                <div className="hidden text-left sm:block">
                  <div className="max-w-[170px] truncate text-xs font-bold leading-tight text-slate-900">
                    {profile.full_name}
                  </div>
                  <div className="max-w-[170px] truncate text-[11px] text-slate-500">
                    {profile.email}
                  </div>
                </div>
                <Badge
                  variant={roleBadgeVariant}
                  className="rounded-full border border-[#7C3AED]/15 bg-[#7C3AED]/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#7C3AED]"
                >
                  {profile.role}
                </Badge>
              </div>

              <Button
                variant="outline"
                size="sm"
                onClick={handleLogout}
                aria-label="Logout"
                className="gap-1.5 rounded-xl border-slate-200 bg-white px-3 text-slate-700 shadow-xs hover:bg-slate-50 hover:text-slate-900"
              >
                <LogOut className="h-4 w-4" />
                <span className="hidden sm:inline">Logout</span>
              </Button>
            </div>
          </div>
        </header>

        {/* Mobile Drawer (Fixed below sticky top header so it works at any scroll position) */}
        {mobileOpen && (
          <>
            <div
              className="fixed inset-0 top-16 z-30 bg-slate-950/40 backdrop-blur-[1px] lg:hidden"
              onClick={() => setMobileOpen(false)}
              aria-hidden="true"
            />
            <div className="fixed inset-x-0 top-16 z-40 max-h-[calc(100vh-4rem)] overflow-y-auto border-b border-slate-800 bg-gradient-to-b from-[#081a42] to-[#061436] p-4 text-slate-200 shadow-2xl lg:hidden">
              <div className="mb-3 flex items-center gap-1.5 px-2 text-xs text-slate-300">
                <Clock className="h-3.5 w-3.5 text-blue-400" />
                <span>
                  Bangladesh Time: {dhakaClock.formattedTime} ({dhakaClock.localDate})
                </span>
              </div>
              <nav className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const active = location.pathname === item.to;
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      onClick={() => setMobileOpen(false)}
                      className={cn(
                        'flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-sm font-medium',
                        active
                          ? 'bg-gradient-to-r from-blue-600 to-blue-500 text-white shadow-sm'
                          : 'text-slate-300 hover:bg-white/10 hover:text-white'
                      )}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </nav>
              {manager && (
                <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.06] p-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    {manager.avatar_url ? (
                      <img
                        src={manager.avatar_url}
                        alt={manager.full_name}
                        className="h-10 w-10 shrink-0 rounded-full border border-white/20 object-cover"
                      />
                    ) : (
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-600 text-xs font-bold text-white">
                        {manager.full_name.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-blue-300">
                        Mess Manager
                      </p>
                      <p className="truncate text-sm font-semibold text-white">{manager.full_name}</p>
                      {manager.room_number && (
                        <p className="truncate text-[11px] text-slate-300/80">{manager.room_number}</p>
                      )}
                    </div>
                  </div>
                  {manager.phone && (
                    <a
                      href={`tel:${manager.phone}`}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white"
                    >
                      <Phone className="h-3.5 w-3.5" />
                      {manager.phone}
                    </a>
                  )}
                </div>
              )}
            </div>
          </>
        )}

        {/* Main Content */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8">
          <div className="mx-auto max-w-6xl">{children}</div>
        </main>
      </div>
    </div>
  );
};
