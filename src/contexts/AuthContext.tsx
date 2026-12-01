import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { getSupabaseClient, isSupabaseConfigured } from '@/lib/supabase';
import type { Profile, UserRole } from '@/types/database';

export type LoginPortal = 'member' | 'accountant' | 'admin';

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  loading: boolean;
  isRecoveryMode: boolean;
  recoveryError: string | null;
  configured: boolean;
  signInWithPortal: (email: string, password: string, portal: LoginPortal) => Promise<Profile>;
  signUpMember: (params: {
    email: string;
    password: string;
    fullName: string;
    phone?: string;
    roomNumber?: string;
  }) => Promise<{ requiresEmailConfirmation: boolean }>;
  signOut: () => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  updatePassword: (newPassword: string, currentPassword?: string) => Promise<void>;
  refreshProfile: () => Promise<Profile | null>;
  clearRecoveryMode: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function isRoleAllowedForPortal(role: UserRole, portal: LoginPortal): boolean {
  if (portal === 'admin') return role === 'admin';
  if (portal === 'accountant') return role === 'accountant' || role === 'admin';
  return role === 'member' || role === 'accountant' || role === 'admin';
}

export function getDefaultRouteForRole(role: UserRole): string {
  if (role === 'admin') return '/admin';
  if (role === 'accountant') return '/accountant';
  return '/member';
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState<boolean>(isSupabaseConfigured);
  const [isRecoveryMode, setIsRecoveryMode] = useState<boolean>(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);

  const fetchProfile = useCallback(async (userId: string): Promise<Profile | null> => {
    if (!isSupabaseConfigured) return null;
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .single();

    if (error) {
      if (error.code === 'PGRST116') {
        return null;
      }
      throw new Error(`Database permission error (${error.code}): ${error.message}`);
    }
    if (!data) {
      return null;
    }
    return data as Profile;
  }, []);

  const refreshProfile = useCallback(async (): Promise<Profile | null> => {
    if (!user) return null;
    const p = await fetchProfile(user.id);
    setProfile(p);
    return p;
  }, [user, fetchProfile]);

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setLoading(false);
      return;
    }

    const supabase = getSupabaseClient();
    let mounted = true;

    const init = async () => {
      try {
        // Handle recovery hash/query links cleanly before HashRouter overwrites URL
        const rawHash = window.location.hash.replace(/^#/, '');
        const hashParams = new URLSearchParams(rawHash);
        const searchParams = new URLSearchParams(window.location.search);

        const urlErr =
          hashParams.get('error_description') || searchParams.get('error_description');
        if (urlErr) {
          setRecoveryError(urlErr.replace(/\+/g, ' '));
          setIsRecoveryMode(true);
        }

        const hashType = hashParams.get('type');
        const accessToken = hashParams.get('access_token');
        const refreshToken = hashParams.get('refresh_token');

        if (hashType === 'recovery' || rawHash.includes('type=recovery')) {
          setIsRecoveryMode(true);
        }

        let {
          data: { session: currentSession },
        } = await supabase.auth.getSession();

        // Fallback: if implicit recovery tokens are in URL hash and session isn't hydrated yet
        if (!currentSession && accessToken && refreshToken && hashType === 'recovery') {
          const { data: setSessData, error: setSessErr } = await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          });
          if (!setSessErr && setSessData.session) {
            currentSession = setSessData.session;
          }
        }

        if (!mounted) return;
        setSession(currentSession);
        setUser(currentSession?.user ?? null);

        if (currentSession?.user) {
          try {
            const p = await fetchProfile(currentSession.user.id);
            if (mounted) {
              if (p && !p.is_active) {
                await supabase.auth.signOut();
                setSession(null);
                setUser(null);
                setProfile(null);
              } else {
                setProfile(p);
              }
            }
          } catch {
            if (mounted) setProfile(null);
          }
        }
      } finally {
        if (mounted) setLoading(false);
      }
    };

    init();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (event, nextSession) => {
      if (!mounted) return;
      if (event === 'PASSWORD_RECOVERY') {
        setIsRecoveryMode(true);
      }
      setSession(nextSession);
      setUser(nextSession?.user ?? null);

      if (nextSession?.user) {
        try {
          const p = await fetchProfile(nextSession.user.id);
          if (mounted) {
            if (p && !p.is_active) {
              await supabase.auth.signOut();
              setSession(null);
              setUser(null);
              setProfile(null);
            } else {
              setProfile(p);
            }
          }
        } catch {
          if (mounted) setProfile(null);
        }
      } else {
        setProfile(null);
      }
      if (mounted) setLoading(false);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [fetchProfile]);

  const signInWithPortal = useCallback(
    async (email: string, password: string, portal: LoginPortal): Promise<Profile> => {
      const supabase = getSupabaseClient();
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password,
      });

      if (error || !data.user) {
        throw new Error(error?.message || 'Invalid email or password.');
      }

      const dbProfile = await fetchProfile(data.user.id);
      if (!dbProfile) {
        await supabase.auth.signOut();
        throw new Error('User profile not found. Please contact the Mess Admin.');
      }

      if (!dbProfile.is_active) {
        await supabase.auth.signOut();
        throw new Error('Your account has been deactivated by the Admin.');
      }

      if (!isRoleAllowedForPortal(dbProfile.role, portal)) {
        await supabase.auth.signOut();
        setSession(null);
        setUser(null);
        setProfile(null);
        if (portal === 'admin') {
          throw new Error('Access denied: this account does not have Admin privileges.');
        }
        throw new Error('Access denied: this account does not have Accountant privileges.');
      }

      setSession(data.session);
      setUser(data.user);
      setProfile(dbProfile);
      return dbProfile;
    },
    [fetchProfile]
  );

  const signUpMember = useCallback(
    async (params: {
      email: string;
      password: string;
      fullName: string;
      phone?: string;
      roomNumber?: string;
    }) => {
      const supabase = getSupabaseClient();
      const redirectTo = `${window.location.origin}${import.meta.env.BASE_URL}#/login`;
      const { data, error } = await supabase.auth.signUp({
        email: params.email.trim().toLowerCase(),
        password: params.password,
        options: {
          emailRedirectTo: redirectTo,
          data: {
            full_name: params.fullName.trim(),
            phone: params.phone?.trim() || null,
            room_number: params.roomNumber?.trim() || null,
          },
        },
      });

      if (error) {
        throw new Error(error.message);
      }

      return {
        requiresEmailConfirmation: !data.session,
      };
    },
    []
  );

  const signOut = useCallback(async () => {
    if (!isSupabaseConfigured) return;
    const supabase = getSupabaseClient();
    await supabase.auth.signOut();
    setSession(null);
    setUser(null);
    setProfile(null);
    setIsRecoveryMode(false);
  }, []);

  const sendPasswordReset = useCallback(async (email: string) => {
    const supabase = getSupabaseClient();
    const redirectTo = `${window.location.origin}${import.meta.env.BASE_URL}`;
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
      redirectTo,
    });
    if (error) {
      throw new Error(error.message);
    }
  }, []);

  const updatePassword = useCallback(
    async (newPassword: string, currentPassword?: string) => {
      const supabase = getSupabaseClient();
      if (currentPassword && user?.email) {
        const { error: verifyErr } = await supabase.auth.signInWithPassword({
          email: user.email,
          password: currentPassword,
        });
        if (verifyErr) {
          throw new Error('Current password is incorrect.');
        }
      }

      const { error } = await supabase.auth.updateUser({
        password: newPassword,
      });
      if (error) {
        throw new Error(error.message);
      }
      setIsRecoveryMode(false);
    },
    [user]
  );

  const clearRecoveryMode = useCallback(() => setIsRecoveryMode(false), []);

  return (
    <AuthContext.Provider
      value={{
        session,
        user,
        profile,
        loading,
        isRecoveryMode,
        recoveryError,
        configured: isSupabaseConfigured,
        signInWithPortal,
        signUpMember,
        signOut,
        sendPasswordReset,
        updatePassword,
        refreshProfile,
        clearRecoveryMode,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
