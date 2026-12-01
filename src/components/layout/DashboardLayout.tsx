import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  CalendarDays,
  Clock,
  CreditCard,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  ShieldCheck,
  UserCheck,
  Users,
  UtensilsCrossed,
  X,
  History,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { LowBalanceWarningPopup } from '@/components/meals/LowBalanceWarningPopup';
import { getZonedDateParts } from '@/lib/mealSchedule';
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

  useEffect(() => {
    const timer = window.setInterval(() => {
      setDhakaClock(getZonedDateParts(new Date(), 'Asia/Dhaka'));
    }, 30_000);
    return () => window.clearInterval(timer);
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
    <div className="min-h-screen bg-background">
      <LowBalanceWarningPopup memberId={profile.id} />
      {/* Top Bar (Mobile + Dhaka Clock Header) */}
      <header className="sticky top-0 z-30 border-b bg-card/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              className="rounded-lg p-2 text-muted-foreground hover:bg-muted lg:hidden"
              aria-label="Toggle navigation"
            >
              {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
            <Link to={navItems[0]?.to || '/member'} className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-xs font-bold tracking-tight text-white">
                MM
              </div>
              <div>
                <span className="text-base font-semibold tracking-tight text-slate-900">
                  MessMeal
                </span>
                <span className="hidden text-xs text-slate-500 sm:block">
                  Meal &amp; Account Ledger
                </span>
              </div>
            </Link>
          </div>

          <div className="flex items-center gap-3 sm:gap-4">
            <div className="hidden items-center gap-1.5 rounded-full border bg-muted/60 px-3 py-1 text-xs font-medium text-muted-foreground md:flex">
              <Clock className="h-3.5 w-3.5 text-primary" />
              <span>
                BD Time: <strong className="text-foreground">{dhakaClock.formattedTime}</strong> (
                {dhakaClock.localDate})
              </span>
            </div>

            <div className="flex items-center gap-2">
              <div className="hidden text-right sm:block">
                <div className="text-sm font-semibold leading-tight">{profile.full_name}</div>
                <div className="text-xs text-muted-foreground">{profile.email}</div>
              </div>
              <Badge variant={roleBadgeVariant} className="uppercase">
                {profile.role}
              </Badge>
              <Button
                variant="outline"
                size="sm"
                onClick={handleLogout}
                aria-label="Logout"
                className="gap-1.5"
              >
                <LogOut className="h-4 w-4" />
                <span className="hidden sm:inline">Logout</span>
              </Button>
            </div>
          </div>
        </div>
      </header>

      <div className="mx-auto flex max-w-7xl flex-col lg:flex-row">
        {/* Desktop Sidebar */}
        <aside className="hidden w-64 shrink-0 border-r bg-card/50 p-4 lg:block lg:min-h-[calc(100vh-4rem)]">
          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = location.pathname === item.to;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={cn(
                    'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
                    active
                      ? 'bg-primary text-primary-foreground shadow-sm'
                      : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </aside>

        {/* Mobile Drawer */}
        {mobileOpen && (
          <div className="border-b bg-card p-3 lg:hidden">
            <div className="mb-2 flex items-center gap-1.5 px-2 text-xs text-muted-foreground">
              <Clock className="h-3.5 w-3.5 text-primary" />
              <span>
                Bangladesh Time: {dhakaClock.formattedTime} ({dhakaClock.localDate})
              </span>
            </div>
            <nav className="grid grid-cols-1 gap-1 sm:grid-cols-2">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = location.pathname === item.to;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={() => setMobileOpen(false)}
                    className={cn(
                      'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium',
                      active
                        ? 'bg-primary text-primary-foreground'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </nav>
          </div>
        )}

        {/* Main Content */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8">{children}</main>
      </div>
    </div>
  );
};
