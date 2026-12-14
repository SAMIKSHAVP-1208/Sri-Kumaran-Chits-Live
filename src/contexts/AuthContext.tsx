import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  auth,
  authPersistenceReady,
  logOut,
  signInWithEmail,
  signInWithGoogle,
  signUpWithEmail,
} from '../lib/firebase';
import { apiGet, apiPost, publicGet } from '../services/api';
import type { BusinessSettings, RequestedSlotType, UserProfile } from '../types';
import { DEFAULT_LOGO_PATH } from '../utils/formatters';

export interface AuthSyncOutcome {
  profile: UserProfile | null;
  needsSignUp?: boolean;
  email?: string;
  displayName?: string;
  switchToLoginWithEmail?: string;
}

interface SyncResponse {
  profile: UserProfile | null;
  needsSignUp?: boolean;
  email?: string;
  displayName?: string;
}

interface CheckEmailResponse {
  exists: boolean;
  hasPasswordProvider: boolean;
  hasGoogleProvider: boolean;
}

interface AuthContextValue {
  firebaseUser: User | null;
  profile: UserProfile | null;
  settings: BusinessSettings;
  loading: boolean;
  authError: string | null;
  clearAuthError: () => void;
  signInWithPortal: (
    portal: 'admin' | 'customer',
    details?: {
      intent?: 'login' | 'signup';
      fullName?: string;
      phone?: string;
      registrationNote?: string;
      requestedChitGroupId?: string | null;
      requestedSlotType?: RequestedSlotType | null;
    },
  ) => Promise<AuthSyncOutcome | null>;
  signInWithEmailPortal: (
    portal: 'admin' | 'customer',
    email: string,
    password: string,
  ) => Promise<AuthSyncOutcome | null>;
  signUpWithEmailPortal: (details: {
    email: string;
    password: string;
    fullName: string;
    phone: string;
    registrationNote?: string;
    requestedChitGroupId?: string | null;
    requestedSlotType?: RequestedSlotType | null;
  }) => Promise<AuthSyncOutcome | null>;
  completeCurrentUserSignUp: (details: {
    fullName: string;
    phone: string;
    registrationNote?: string;
    requestedChitGroupId?: string | null;
    requestedSlotType?: RequestedSlotType | null;
  }) => Promise<UserProfile | null>;
  submitPendingDetails: (details: {
    fullName: string;
    phone: string;
    registrationNote: string;
    requestedChitGroupId?: string | null;
    requestedSlotType?: RequestedSlotType | null;
  }) => Promise<UserProfile | null>;
  refreshProfile: () => Promise<void>;
  refreshSettings: () => Promise<void>;
  signOutUser: () => Promise<void>;
}

const DEFAULT_SETTINGS: BusinessSettings = {
  id: '',
  businessName: 'Sri Kumaran Chits',
  tagline: 'Trust Today. Wealth Tomorrow.',
  logoFileId: null,
  logoUrl: DEFAULT_LOGO_PATH,
  address: '',
  contactNumber: '',
  email: '',
  currency: 'INR',
  interestRate: '1.40',
  defaultOwnerCommission: '2000.00',
};

const AuthContext = createContext<AuthContextValue | null>(null);

async function checkEmailRegistration(email: string): Promise<CheckEmailResponse | null> {
  try {
    const res = await fetch('/api/auth/check-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.trim().toLowerCase() }),
    });
    if (!res.ok) return null;
    return (await res.json()) as CheckEmailResponse;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [settings, setSettings] = useState<BusinessSettings>(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const refreshSettings = useCallback(async () => {
    try {
      const data = await publicGet<{ settings: BusinessSettings }>('/api/settings/public');
      if (data.settings) setSettings(data.settings);
    } catch {
      // Keep default branding fallback silently
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!auth.currentUser) {
      setProfile(null);
      return;
    }
    try {
      const data = await apiGet<{ profile: UserProfile | null }>('/api/auth/me');
      setProfile(data.profile);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to load account details.');
    }
  }, []);

  useEffect(() => {
    void refreshSettings();
  }, [refreshSettings]);

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;

    void (async () => {
      await authPersistenceReady;
      await auth.authStateReady();
      if (!active) return;

      unsubscribe = onAuthStateChanged(auth, async (user) => {
        if (!active) return;
        setFirebaseUser(user);
        if (!user) {
          setProfile(null);
          setLoading(false);
          return;
        }
        try {
          const data = await apiGet<{ profile: UserProfile | null }>('/api/auth/me');
          if (active) setProfile(data.profile);
        } catch (err) {
          console.error('Failed to restore session:', err);
          if (active) setProfile(null);
        } finally {
          if (active) setLoading(false);
        }
      });
    })();

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);

  const signInWithPortal = useCallback(
    async (
      portal: 'admin' | 'customer',
      details?: {
        intent?: 'login' | 'signup';
        fullName?: string;
        phone?: string;
        registrationNote?: string;
        requestedChitGroupId?: string | null;
        requestedSlotType?: RequestedSlotType | null;
      },
    ): Promise<AuthSyncOutcome | null> => {
      setAuthError(null);
      try {
        await signInWithGoogle();
        const data = await apiPost<SyncResponse>('/api/auth/sync', {
          portal,
          intent: details?.intent ?? 'login',
          fullName: details?.fullName,
          phone: details?.phone,
          registrationNote: details?.registrationNote,
          requestedChitGroupId: details?.requestedChitGroupId,
          requestedSlotType: details?.requestedSlotType,
        });
        setProfile(data.profile);
        return {
          profile: data.profile,
          needsSignUp: Boolean(data.needsSignUp),
          email: data.email,
          displayName: data.displayName,
        };
      } catch (err: unknown) {
        const code = (err as { code?: string })?.code;
        if (code === 'auth/popup-closed-by-user') {
          setAuthError('Sign-in popup was closed before completing authentication.');
          return null;
        }
        if (code === 'auth/popup-blocked') {
          setAuthError('Your browser blocked the sign-in popup. Allow popups and try again.');
          return null;
        }
        setAuthError(err instanceof Error ? err.message : 'Sign-in failed. Please try again.');
        return null;
      }
    },
    [],
  );

  const signInWithEmailPortal = useCallback(
    async (
      portal: 'admin' | 'customer',
      email: string,
      password: string,
    ): Promise<AuthSyncOutcome | null> => {
      setAuthError(null);
      const cleanEmail = email.trim().toLowerCase();
      try {
        await signInWithEmail(cleanEmail, password);
        const data = await apiPost<SyncResponse>('/api/auth/sync', {
          portal,
          intent: 'login',
        });
        setProfile(data.profile);
        return {
          profile: data.profile,
          needsSignUp: Boolean(data.needsSignUp),
          email: data.email || cleanEmail,
          displayName: data.displayName,
        };
      } catch (err: unknown) {
        const code = (err as { code?: string })?.code;
        if (code === 'auth/user-not-found') {
          return {
            profile: null,
            needsSignUp: true,
            email: cleanEmail,
          };
        }
        if (code === 'auth/invalid-credential' || code === 'auth/wrong-password') {
          const check = await checkEmailRegistration(cleanEmail);
          if (check && !check.exists) {
            return {
              profile: null,
              needsSignUp: true,
              email: cleanEmail,
            };
          }
          if (check && check.exists && !check.hasPasswordProvider && check.hasGoogleProvider) {
            setAuthError(
              'This email is linked with Google Sign-In. Please click "Continue with Google" above.',
            );
            return null;
          }
          setAuthError('Incorrect email or password. Please check your credentials and try again.');
          return null;
        }
        if (code === 'auth/invalid-email') {
          setAuthError('Please enter a valid email address.');
          return null;
        }
        if (code === 'auth/too-many-requests') {
          setAuthError('Too many failed attempts. Please wait a moment or try Google Sign-In.');
          return null;
        }
        setAuthError(err instanceof Error ? err.message : 'Unable to log in. Please try again.');
        return null;
      }
    },
    [],
  );

  const signUpWithEmailPortal = useCallback(
    async (details: {
      email: string;
      password: string;
      fullName: string;
      phone: string;
      registrationNote?: string;
      requestedChitGroupId?: string | null;
      requestedSlotType?: RequestedSlotType | null;
    }): Promise<AuthSyncOutcome | null> => {
      setAuthError(null);
      const cleanEmail = details.email.trim().toLowerCase();
      try {
        await signUpWithEmail(cleanEmail, details.password, details.fullName);
        const data = await apiPost<SyncResponse>('/api/auth/sync', {
          portal: 'customer',
          intent: 'signup',
          fullName: details.fullName.trim(),
          phone: details.phone.trim(),
          registrationNote: details.registrationNote?.trim() ?? '',
          requestedChitGroupId: details.requestedChitGroupId ?? null,
          requestedSlotType: details.requestedSlotType ?? null,
        });
        setProfile(data.profile);
        return { profile: data.profile, needsSignUp: false };
      } catch (err: unknown) {
        const code = (err as { code?: string })?.code;
        if (code === 'auth/email-already-in-use') {
          return {
            profile: null,
            switchToLoginWithEmail: cleanEmail,
          };
        }
        if (code === 'auth/weak-password') {
          setAuthError('Password must be at least 6 characters long.');
          return null;
        }
        if (code === 'auth/invalid-email') {
          setAuthError('Please enter a valid email address.');
          return null;
        }
        setAuthError(
          err instanceof Error ? err.message : 'Unable to complete Sign Up. Please try again.',
        );
        return null;
      }
    },
    [],
  );

  const completeCurrentUserSignUp = useCallback(
    async (details: {
      fullName: string;
      phone: string;
      registrationNote?: string;
      requestedChitGroupId?: string | null;
      requestedSlotType?: RequestedSlotType | null;
    }) => {
      setAuthError(null);
      const data = await apiPost<SyncResponse>('/api/auth/sync', {
        portal: 'customer',
        intent: 'signup',
        fullName: details.fullName.trim(),
        phone: details.phone.trim(),
        registrationNote: details.registrationNote?.trim() ?? '',
        requestedChitGroupId: details.requestedChitGroupId ?? null,
        requestedSlotType: details.requestedSlotType ?? null,
      });
      setProfile(data.profile);
      return data.profile;
    },
    [],
  );

  const submitPendingDetails = useCallback(
    async (details: {
      fullName: string;
      phone: string;
      registrationNote: string;
      requestedChitGroupId?: string | null;
      requestedSlotType?: RequestedSlotType | null;
    }) => {
      setAuthError(null);
      const data = await apiPost<{ profile: UserProfile }>('/api/auth/sync', {
        portal: 'customer',
        intent: 'signup',
        ...details,
      });
      setProfile(data.profile);
      return data.profile;
    },
    [],
  );

  const signOutUser = useCallback(async () => {
    setAuthError(null);
    await logOut();
    setProfile(null);
    setFirebaseUser(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        settings,
        loading,
        authError,
        clearAuthError: () => setAuthError(null),
        signInWithPortal,
        signInWithEmailPortal,
        signUpWithEmailPortal,
        completeCurrentUserSignUp,
        submitPendingDetails,
        refreshProfile,
        refreshSettings,
        signOutUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider.');
  }
  return ctx;
}
