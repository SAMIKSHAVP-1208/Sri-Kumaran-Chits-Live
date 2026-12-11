import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth, logOut, signInWithGoogle } from '../lib/firebase';
import { apiGet, apiPost, publicGet } from '../services/api';
import type { BusinessSettings, UserProfile } from '../types';
import { DEFAULT_LOGO_PATH } from '../utils/formatters';

interface AuthContextValue {
  firebaseUser: User | null;
  profile: UserProfile | null;
  settings: BusinessSettings;
  loading: boolean;
  authError: string | null;
  clearAuthError: () => void;
  signInWithPortal: (
    portal: 'admin' | 'customer',
    details?: { fullName?: string; phone?: string; registrationNote?: string },
  ) => Promise<UserProfile | null>;
  submitPendingDetails: (details: {
    fullName: string;
    phone: string;
    registrationNote: string;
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
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (!user) {
        setProfile(null);
        setLoading(false);
        return;
      }
      try {
        const data = await apiGet<{ profile: UserProfile | null }>('/api/auth/me');
        setProfile(data.profile);
      } catch (err) {
        console.error('Failed to restore session:', err);
        setProfile(null);
      } finally {
        setLoading(false);
      }
    });
    return () => unsubscribe();
  }, []);

  const signInWithPortal = useCallback(
    async (
      portal: 'admin' | 'customer',
      details?: { fullName?: string; phone?: string; registrationNote?: string },
    ): Promise<UserProfile | null> => {
      setAuthError(null);
      try {
        await signInWithGoogle();
        const data = await apiPost<{ profile: UserProfile }>('/api/auth/sync', {
          portal,
          ...details,
        });
        setProfile(data.profile);
        return data.profile;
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

  const submitPendingDetails = useCallback(
    async (details: { fullName: string; phone: string; registrationNote: string }) => {
      setAuthError(null);
      const data = await apiPost<{ profile: UserProfile }>('/api/auth/sync', {
        portal: 'customer',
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
