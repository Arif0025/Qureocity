import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';
import { AppState } from 'react-native';
import type { User } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';
import { supabase } from '../lib/supabase';

export type StaffProfile = {
  id: string;
  name: string;
  role: 'staff' | 'admin';
};

export type TermsSummary = {
  id: string;
  version: number;
  title: string;
  /** Only sent while the employee still has to accept this version. */
  body: string | null;
  change_summary: string | null;
  published_at: string;
  accepted_at: string | null;
};

export type OnboardingState = {
  must_change_password: boolean;
  onboarded: boolean;
  terms_accepted: boolean;
  last_accepted_version: number | null;
  terms: TermsSummary | null;
};

type SessionStatus = 'loading' | 'signed-out' | 'signed-in';

type StaffSessionValue = {
  status: SessionStatus;
  profile: StaffProfile | null;
  /** Null until the server has answered once for this session. */
  onboarding: OnboardingState | null;
  needsOnboarding: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshOnboarding: () => Promise<void>;
};

const StaffSessionContext = createContext<StaffSessionValue | null>(null);
const STAFF_PROFILE_CACHE_KEY = 'qureocity.staff-profile-cache';
// Re-check terms and account status at most this often when the app returns to the foreground.
const FOREGROUND_RECHECK_MS = 60_000;

class AccountRejectedError extends Error {}

type StateResponse = OnboardingState & { profile: { id: string; name: string; role: string } };

/**
 * One server call returns the verified employee profile and onboarding state.
 * Throws AccountRejectedError when the account is no longer an employee, so the
 * caller can sign out; other errors (offline, timeouts) are left to the caller.
 */
async function fetchLegacyProfile(): Promise<{ profile: StaffProfile; onboarding: null }> {
  const { data: auth } = await supabase.auth.getUser();
  const userId = auth.user?.id;
  if (!userId) throw new AccountRejectedError('Sign in again.');
  const { data, error } = await supabase.from('employees').select('id, name, role').eq('id', userId).maybeSingle();
  if (error) throw new Error('We could not verify your staff account. Please try again.');
  if (!data || (data.role !== 'staff' && data.role !== 'admin')) {
    throw new AccountRejectedError('This account is not registered as a QureoCity staff member.');
  }
  return { profile: { id: data.id, name: data.name, role: data.role }, onboarding: null };
}

async function fetchSessionState(): Promise<{ profile: StaffProfile; onboarding: OnboardingState | null }> {
  const { data, error } = await supabase.rpc('employee_onboarding_state');
  if (error) {
    // Database not migrated yet (function missing): keep the old profile check
    // and skip onboarding, so the app keeps working until 0142 is applied.
    if (error.code === 'PGRST202') return fetchLegacyProfile();
    if (error.code === '42501') {
      // A paused staff account gets its own message from the server.
      throw new AccountRejectedError(/paused/i.test(error.message ?? '') ? error.message : 'This account is not registered as a QureoCity staff member.');
    }
    throw new Error('We could not verify your staff account. Please try again.');
  }
  const state = data as StateResponse;
  const role = state?.profile?.role;
  if (role !== 'staff' && role !== 'admin') throw new AccountRejectedError('This account is not registered as a QureoCity staff member.');
  return {
    profile: { id: state.profile.id, name: state.profile.name, role },
    onboarding: {
      must_change_password: Boolean(state.must_change_password),
      onboarded: Boolean(state.onboarded),
      terms_accepted: Boolean(state.terms_accepted),
      last_accepted_version: state.last_accepted_version ?? null,
      terms: state.terms ?? null,
    },
  };
}

async function saveStaffProfile(profile: StaffProfile) {
  await SecureStore.setItemAsync(STAFF_PROFILE_CACHE_KEY, JSON.stringify(profile)).catch(() => undefined);
}

async function readStaffProfile(userId: string): Promise<StaffProfile | null> {
  const serialized = await SecureStore.getItemAsync(STAFF_PROFILE_CACHE_KEY).catch(() => null);
  if (!serialized) return null;
  try {
    const cached = JSON.parse(serialized) as Partial<StaffProfile>;
    if (cached.id !== userId || typeof cached.name !== 'string' || (cached.role !== 'staff' && cached.role !== 'admin')) return null;
    return { id: cached.id, name: cached.name, role: cached.role };
  } catch {
    return null;
  }
}

function sameProfile(a: StaffProfile | null, b: StaffProfile) {
  return !!a && a.id === b.id && a.name === b.name && a.role === b.role;
}

export function StaffSessionProvider({ children }: PropsWithChildren) {
  const [status, setStatus] = useState<SessionStatus>('loading');
  const [profile, setProfile] = useState<StaffProfile | null>(null);
  const [onboarding, setOnboarding] = useState<OnboardingState | null>(null);
  const operation = useRef(0);
  const lastCheck = useRef(0);
  const statusRef = useRef<SessionStatus>('loading');
  statusRef.current = status;

  const applyState = useCallback(async (next: { profile: StaffProfile; onboarding: OnboardingState | null }) => {
    lastCheck.current = Date.now();
    await saveStaffProfile(next.profile);
    // Keep the same object when nothing changed so dashboards don't re-render.
    setProfile((current) => (sameProfile(current, next.profile) ? current : next.profile));
    setOnboarding(next.onboarding);
  }, []);

  const rejectAccount = useCallback(async () => {
    operation.current += 1;
    setProfile(null);
    setOnboarding(null);
    setStatus('signed-out');
    await SecureStore.deleteItemAsync(STAFF_PROFILE_CACHE_KEY).catch(() => undefined);
    await supabase.auth.signOut().catch(() => undefined);
  }, []);

  // A restored session shows the cached profile at once, then the server
  // confirms the account still exists, its current role, and onboarding.
  // Before this, a removed or demoted employee kept the cached role.
  const verifyInBackground = useCallback(async (currentOperation: number) => {
    try {
      const next = await fetchSessionState();
      if (operation.current !== currentOperation) return;
      await applyState(next);
    } catch (cause) {
      if (operation.current !== currentOperation) return;
      if (cause instanceof AccountRejectedError) await rejectAccount();
      // Offline or a server hiccup: keep the cached session; the next foreground retries.
    }
  }, [applyState, rejectAccount]);

  const restoreSession = useCallback(async (user: User) => {
    const currentOperation = ++operation.current;
    const cachedProfile = await readStaffProfile(user.id);
    if (operation.current !== currentOperation) return;
    if (cachedProfile) {
      setProfile(cachedProfile);
      setStatus('signed-in');
      void verifyInBackground(currentOperation);
      return;
    }
    try {
      const next = await fetchSessionState();
      if (operation.current !== currentOperation) return;
      await applyState(next);
      setStatus('signed-in');
    } catch {
      if (operation.current !== currentOperation) return;
      await rejectAccount();
    }
  }, [applyState, rejectAccount, verifyInBackground]);

  useEffect(() => {
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT' || !session) {
        operation.current += 1;
        setProfile(null);
        setOnboarding(null);
        setStatus('signed-out');
        void SecureStore.deleteItemAsync(STAFF_PROFILE_CACHE_KEY).catch(() => undefined);
        return;
      }

      if (event === 'INITIAL_SESSION') {
        queueMicrotask(() => void restoreSession(session.user));
      }
    });

    return () => listener.subscription.unsubscribe();
  }, [restoreSession]);

  const refreshOnboarding = useCallback(async () => {
    if (statusRef.current !== 'signed-in') return;
    const currentOperation = operation.current;
    try {
      const next = await fetchSessionState();
      if (operation.current !== currentOperation) return;
      await applyState(next);
    } catch (cause) {
      if (operation.current !== currentOperation) return;
      if (cause instanceof AccountRejectedError) { await rejectAccount(); return; }
      throw cause;
    }
  }, [applyState, rejectAccount]);

  // Pick up new terms, role changes and removed accounts when the app returns to the foreground.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active' || statusRef.current !== 'signed-in') return;
      if (Date.now() - lastCheck.current < FOREGROUND_RECHECK_MS) return;
      void refreshOnboarding().catch(() => undefined);
    });
    return () => subscription.remove();
  }, [refreshOnboarding]);

  const signIn = useCallback(async (email: string, password: string) => {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error || !data.user) {
      throw new Error('Email or password is incorrect. Please try again.');
    }

    try {
      const next = await fetchSessionState();
      operation.current += 1;
      await applyState(next);
      setStatus('signed-in');
    } catch (cause) {
      await supabase.auth.signOut();
      throw cause;
    }
  }, [applyState]);

  const signOut = useCallback(async () => {
    const pushToken = await SecureStore.getItemAsync('qureocity.mobile-push-token').catch(() => null);
    if (pushToken) {
      const { error: pushRemoveError } = await supabase.rpc('mobile_push_unregister_device', { p_token: pushToken });
      if (!pushRemoveError) await SecureStore.deleteItemAsync('qureocity.mobile-push-token').catch(() => undefined);
    }
    const { error } = await supabase.auth.signOut();
    if (error) throw new Error('Unable to sign out. Please try again.');
    await SecureStore.deleteItemAsync(STAFF_PROFILE_CACHE_KEY).catch(() => undefined);
  }, []);

  const needsOnboarding = !!onboarding && (
    !onboarding.onboarded || onboarding.must_change_password || !onboarding.terms_accepted
  );

  const value = useMemo(
    () => ({ status, profile, onboarding, needsOnboarding, signIn, signOut, refreshOnboarding }),
    [status, profile, onboarding, needsOnboarding, signIn, signOut, refreshOnboarding],
  );

  return <StaffSessionContext.Provider value={value}>{children}</StaffSessionContext.Provider>;
}

export function useStaffSession(): StaffSessionValue {
  const context = useContext(StaffSessionContext);
  if (!context) throw new Error('useStaffSession must be used within StaffSessionProvider.');
  return context;
}
