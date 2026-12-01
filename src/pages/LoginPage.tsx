import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Calculator,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Shield,
  User,
  UserPlus,
} from 'lucide-react';
import { getDefaultRouteForRole, type LoginPortal, useAuth } from '@/contexts/AuthContext';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export const LoginPage: React.FC = () => {
  const {
    user,
    profile,
    configured,
    isRecoveryMode,
    signInWithPortal,
    signUpMember,
    sendPasswordReset,
  } = useAuth();
  const navigate = useNavigate();

  const [portal, setPortal] = useState<LoginPortal>('member');
  const [view, setView] = useState<'login' | 'signup' | 'forgot'>('login');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [roomNumber, setRoomNumber] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isRecoveryMode) {
      navigate('/reset-password', { replace: true });
      return;
    }
    if (user && profile) {
      navigate(getDefaultRouteForRole(profile.role), { replace: true });
    }
  }, [user, profile, isRecoveryMode, navigate]);

  const switchView = (nextView: 'login' | 'signup' | 'forgot') => {
    setView(nextView);
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      const loggedInProfile = await signInWithPortal(email, password, portal);
      navigate(getDefaultRouteForRole(loggedInProfile.role), { replace: true });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Login failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    if (!roomNumber.trim()) {
      setErrorMsg('Please enter your Floor / Room number before signing up.');
      return;
    }
    if (password.length < 8) {
      setErrorMsg('Password must be at least 8 characters long.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await signUpMember({
        email,
        password,
        fullName,
        phone,
        roomNumber,
      });
      if (res.requiresEmailConfirmation) {
        setSuccessMsg(
          'Member account created! Please check your email inbox to confirm your address before signing in.'
        );
      } else {
        setSuccessMsg('Member account created and signed in!');
      }
      setView('login');
      setPortal('member');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      await sendPasswordReset(email);
      setSuccessMsg(
        'If an account exists for that email, a password reset link has been sent.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to send password reset email.');
    } finally {
      setSubmitting(false);
    }
  };

  const portalMeta: Record<
    LoginPortal,
    { label: string; desc: string; icon: React.ComponentType<{ className?: string }> }
  > = {
    member: {
      label: 'Member Login',
      desc: 'Manage your daily meals, schedule dates, and view deposits.',
      icon: User,
    },
    accountant: {
      label: 'Accountant Login',
      desc: 'Record bazar expenses, member deposits, and monthly settlements.',
      icon: Calculator,
    },
    admin: {
      label: 'Admin Login',
      desc: 'Restricted to authorized Mess Admin. Protected by database RLS.',
      icon: Shield,
    },
  };

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-gradient-to-br from-slate-100 via-blue-50/70 to-indigo-100/60 px-4 py-10">
      {/* Ambient soft background accents */}
      <div className="pointer-events-none absolute -left-24 -top-24 h-80 w-80 rounded-full bg-blue-200/40 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-24 -right-24 h-80 w-80 rounded-full bg-teal-200/40 blur-3xl" />

      <div className="relative z-10 mb-6 flex flex-col items-center text-center">
        <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-600 to-teal-500 text-base font-extrabold tracking-tight text-white shadow-lg shadow-blue-600/25 ring-4 ring-white/80">
          MM
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">MessMeal</h1>
        <p className="mt-0.5 text-xs font-medium text-slate-500">
          Meal Scheduling &amp; Mess Accounting · Asia/Dhaka
        </p>
      </div>

      {!configured && (
        <Alert variant="warning" className="relative z-10 mb-6 max-w-md rounded-2xl bg-white/95 shadow-sm">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
            <div>
              <p className="font-semibold">Supabase Configuration Required</p>
              <p className="mt-1 text-xs">
                Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> in{' '}
                <code>.env</code> (local) or GitHub Repository Secrets (deployment).
              </p>
            </div>
          </div>
        </Alert>
      )}

      <Card className="relative z-10 w-full max-w-md rounded-3xl border border-white/90 bg-white/95 shadow-xl shadow-slate-900/5 backdrop-blur-md">
        <CardHeader className="space-y-1 border-b border-slate-100 pb-4 text-center">
          <CardTitle className="text-xl font-bold text-slate-900">
            {view === 'login'
              ? portalMeta[portal].label
              : view === 'signup'
                ? 'Create Member Account'
                : 'Reset Password'}
          </CardTitle>
          <CardDescription className="text-xs text-slate-500">
            {view === 'login'
              ? portalMeta[portal].desc
              : view === 'signup'
                ? 'Register as a mess member. Admin accounts cannot be created publicly.'
                : 'Enter your registered email to receive a password reset link.'}
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4 pt-5">
          {errorMsg && <Alert variant="destructive">{errorMsg}</Alert>}
          {successMsg && (
            <Alert variant="success" className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{successMsg}</span>
            </Alert>
          )}

          {view === 'login' && (
            <>
              <div>
                <Label className="mb-2 block text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Account Portal
                </Label>
                <div className="grid grid-cols-3 gap-1 rounded-2xl bg-slate-100/90 p-1">
                  {(['member', 'accountant', 'admin'] as LoginPortal[]).map((p) => {
                    const Icon = portalMeta[p].icon;
                    const active = portal === p;
                    return (
                      <button
                        key={p}
                        type="button"
                        onClick={() => {
                          setPortal(p);
                          setErrorMsg(null);
                        }}
                        className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition-all ${
                          active
                            ? 'bg-white text-blue-600 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        <span className="capitalize">{p}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <form onSubmit={handleLogin} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="login-email" className="text-xs font-semibold text-slate-700">
                    Email
                  </Label>
                  <div className="relative">
                    <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <Input
                      id="login-email"
                      type="email"
                      required
                      autoComplete="email"
                      placeholder="you@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="h-11 rounded-xl border-slate-200 bg-slate-50/70 pl-10 focus:bg-white"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="login-password" className="text-xs font-semibold text-slate-700">
                      Password
                    </Label>
                    <button
                      type="button"
                      onClick={() => switchView('forgot')}
                      className="text-xs font-semibold text-blue-600 hover:text-blue-700 hover:underline"
                    >
                      Forgot password?
                    </button>
                  </div>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <Input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      placeholder="••••••••"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="h-11 rounded-xl border-slate-200 bg-slate-50/70 pl-10 pr-10 focus:bg-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <Button
                  type="submit"
                  className="h-11 w-full rounded-full bg-gradient-to-r from-blue-600 to-indigo-600 text-sm font-semibold text-white shadow-md shadow-blue-600/25 transition-all hover:from-blue-700 hover:to-indigo-700"
                  disabled={submitting || !configured}
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Signing in...
                    </>
                  ) : (
                    <>
                      <Lock className="h-4 w-4" />
                      Sign In as {portal.charAt(0).toUpperCase() + portal.slice(1)}
                    </>
                  )}
                </Button>
              </form>

              <div className="space-y-2 border-t border-slate-100 pt-4 text-center text-xs text-slate-500">
                <div>
                  New mess member?{' '}
                  <button
                    type="button"
                    onClick={() => switchView('signup')}
                    className="font-semibold text-teal-600 hover:text-teal-700 hover:underline"
                  >
                    Member Sign Up
                  </button>
                </div>
                <div>
                  <Link
                    to="/overview"
                    className="inline-flex items-center gap-1 font-semibold text-blue-600 underline-offset-2 hover:text-blue-700 hover:underline"
                  >
                    View Today&apos;s Running Meals (No login required) →
                  </Link>
                </div>
              </div>
            </>
          )}

          {view === 'signup' && (
            <>
              <form onSubmit={handleSignUp} className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="signup-name">Full Name</Label>
                  <Input
                    id="signup-name"
                    required
                    placeholder="e.g. Shahriar Ahmed"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="signup-phone">Phone (optional)</Label>
                    <Input
                      id="signup-phone"
                      placeholder="017XXXXXXXX"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="signup-room">Floor / Room Number *</Label>
                    <Input
                      id="signup-room"
                      required
                      placeholder="e.g. 3rd Floor"
                      value={roomNumber}
                      onChange={(e) => setRoomNumber(e.target.value)}
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="signup-email">Email</Label>
                  <Input
                    id="signup-email"
                    type="email"
                    required
                    placeholder="member@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="signup-password">Password (min 8 chars)</Label>
                  <Input
                    id="signup-password"
                    type="password"
                    required
                    minLength={8}
                    placeholder="Create a strong password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>

                {roomNumber.trim().length > 0 ? (
                  <Button
                    type="submit"
                    className="h-11 w-full rounded-full bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md shadow-blue-600/25 hover:from-blue-700 hover:to-indigo-700"
                    disabled={submitting || !configured}
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Creating Account...
                      </>
                    ) : (
                      <>
                        <UserPlus className="h-4 w-4" />
                        Register Member Account
                      </>
                    )}
                  </Button>
                ) : (
                  <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-center text-xs font-medium text-amber-800">
                    Enter your Floor / Room Number above to unlock Sign Up.
                  </p>
                )}
              </form>

              <div className="border-t border-slate-100 pt-3 text-center">
                <button
                  type="button"
                  onClick={() => switchView('login')}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to Sign In
                </button>
              </div>
            </>
          )}

          {view === 'forgot' && (
            <>
              <form onSubmit={handleForgotPassword} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="reset-email">Account Email</Label>
                  <Input
                    id="reset-email"
                    type="email"
                    required
                    placeholder="you@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
                <Button
                  type="submit"
                  className="w-full bg-slate-900 text-white hover:bg-slate-800"
                  disabled={submitting || !configured}
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Sending link...
                    </>
                  ) : (
                    <>
                      <KeyRound className="h-4 w-4" />
                      Send Password Reset Link
                    </>
                  )}
                </Button>
              </form>

              <div className="border-t border-slate-100 pt-3 text-center">
                <button
                  type="button"
                  onClick={() => switchView('login')}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to Sign In
                </button>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
};
