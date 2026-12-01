import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  KeyRound,
  Loader2,
  Lock,
  Shield,
  User,
  UserPlus,
  UtensilsCrossed,
} from 'lucide-react';
import { getDefaultRouteForRole, type LoginPortal, useAuth } from '@/contexts/AuthContext';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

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
  const [authTab, setAuthTab] = useState<'login' | 'signup' | 'forgot'>('login');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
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
      setAuthTab('login');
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
      desc: 'Toggle your daily Lunch & Dinner and check your meal balance.',
      icon: User,
    },
    accountant: {
      label: 'Accountant Login',
      desc: 'Record bazar expenses, member deposits, and monthly settlements.',
      icon: Calculator,
    },
    admin: {
      label: 'Admin Login',
      desc: 'Restricted to authorized Mess Admin. Verified by database RLS.',
      icon: Shield,
    },
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-br from-emerald-50 via-slate-50 to-teal-50 px-4 py-10">
      <div className="mb-6 flex items-center gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-md">
          <UtensilsCrossed className="h-6 w-6" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">MessMeal Manager</h1>
          <p className="text-sm text-muted-foreground">
            Free-Tier Automated Meal & Financial System (Asia/Dhaka)
          </p>
        </div>
      </div>

      {!configured && (
        <Alert variant="warning" className="mb-6 max-w-md">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
            <div>
              <p className="font-semibold">Supabase Configuration Required</p>
              <p className="mt-1 text-xs">
                Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> in{' '}
                <code>.env</code> (local) or GitHub Repository Secrets (deployment). See{' '}
                <code>README.md</code> for setup instructions.
              </p>
            </div>
          </div>
        </Alert>
      )}

      <Card className="w-full max-w-md shadow-lg">
        <CardHeader className="pb-4">
          <CardTitle>
            {authTab === 'login'
              ? portalMeta[portal].label
              : authTab === 'signup'
                ? 'Member Registration'
                : 'Reset Password'}
          </CardTitle>
          <CardDescription>
            {authTab === 'login'
              ? portalMeta[portal].desc
              : authTab === 'signup'
                ? 'Create a regular Mess Member account. Admin accounts cannot be created publicly.'
                : 'Enter your account email to receive a secure password reset link.'}
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          <Tabs
            value={authTab}
            onValueChange={(val) => {
              setAuthTab(val as 'login' | 'signup' | 'forgot');
              setErrorMsg(null);
              setSuccessMsg(null);
            }}
          >
            <TabsList className="grid w-full grid-cols-3">
              <TabsTrigger value="login">Sign In</TabsTrigger>
              <TabsTrigger value="signup">Member Sign Up</TabsTrigger>
              <TabsTrigger value="forgot">Reset</TabsTrigger>
            </TabsList>

            {errorMsg && (
              <Alert variant="destructive" className="mt-3">
                {errorMsg}
              </Alert>
            )}
            {successMsg && (
              <Alert variant="success" className="mt-3 flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{successMsg}</span>
              </Alert>
            )}

            <TabsContent value="login" className="space-y-4">
              <div>
                <Label className="mb-2 block text-xs uppercase tracking-wider text-muted-foreground">
                  Select Login Portal
                </Label>
                <div className="grid grid-cols-3 gap-2">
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
                        className={`flex flex-col items-center gap-1 rounded-lg border p-2.5 text-xs font-medium transition-all ${
                          active
                            ? 'border-primary bg-emerald-50 text-primary ring-1 ring-primary'
                            : 'border-border bg-background text-muted-foreground hover:bg-muted'
                        }`}
                      >
                        <Icon className="h-4 w-4" />
                        <span className="capitalize">{p}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <form onSubmit={handleLogin} className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="login-email">Email</Label>
                  <Input
                    id="login-email"
                    type="email"
                    required
                    autoComplete="email"
                    placeholder="you@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="login-password">Password</Label>
                  <Input
                    id="login-password"
                    type="password"
                    required
                    autoComplete="current-password"
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>

                <Button
                  type="submit"
                  className="w-full"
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
            </TabsContent>

            <TabsContent value="signup" className="space-y-3">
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
                    <Label htmlFor="signup-room">Room / Floor</Label>
                    <Input
                      id="signup-room"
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

                <Button type="submit" className="w-full" disabled={submitting || !configured}>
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
              </form>
            </TabsContent>

            <TabsContent value="forgot" className="space-y-3">
              <form onSubmit={handleForgotPassword} className="space-y-3">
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
                <Button type="submit" className="w-full" disabled={submitting || !configured}>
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
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
    </div>
  );
};
