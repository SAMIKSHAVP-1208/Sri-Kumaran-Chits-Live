import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { BrandLogo } from '../../components/BrandLogo';
import { FullPageLoader } from '../../components/FullPageLoader';
import { NoticeBanner } from '../../components/UiStates';
import { useAuth } from '../../contexts/AuthContext';
import { sendAppPasswordReset } from '../../lib/firebase';
import type { UserProfile } from '../../types';

export function AdminLoginPage() {
  const {
    profile,
    settings,
    loading,
    authError,
    clearAuthError,
    signInWithPortal,
    signInWithEmailPortal,
  } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [sendingReset, setSendingReset] = useState(false);
  const [roleMessage, setRoleMessage] = useState<string | null>(null);
  const [resetSuccess, setResetSuccess] = useState<string | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!loading && profile) {
      if ((profile.role === 'owner' || profile.role === 'admin') && profile.status === 'active') {
        navigate('/admin', { replace: true });
      }
    }
  }, [loading, profile, navigate]);

  if (loading) {
    return <FullPageLoader />;
  }

  const handleOutcomeProfile = (synced: UserProfile | null, needsSignUp?: boolean) => {
    if (needsSignUp) {
      setRoleMessage(
        'This email is not registered as an administrator. If you are a customer, please use the Sign Up tab to request portal access.',
      );
      return;
    }
    if (!synced) return;
    if ((synced.role === 'owner' || synced.role === 'admin') && synced.status === 'active') {
      navigate('/admin', { replace: true });
    } else if (synced.status === 'pending') {
      setRoleMessage(
        'This email is not authorized as an administrator. If you are a member, your account is awaiting approval in the Customer Portal.',
      );
    } else if (synced.status === 'suspended') {
      setRoleMessage('This account has been suspended. Contact the business owner.');
    } else {
      setRoleMessage(
        'This account belongs to a customer profile. Use the Customer Portal login to view your chits.',
      );
    }
  };

  const handleGoogleSignIn = async () => {
    setSubmitting(true);
    setRoleMessage(null);
    clearAuthError();
    try {
      const outcome = await signInWithPortal('admin', { intent: 'login' });
      if (!outcome) return;
      handleOutcomeProfile(outcome.profile, outcome.needsSignUp);
    } finally {
      setSubmitting(false);
    }
  };

  const handleEmailSignIn = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      setRoleMessage('Enter your administrator email and password.');
      return;
    }
    setSubmitting(true);
    setRoleMessage(null);
    setResetSuccess(null);
    clearAuthError();
    try {
      const outcome = await signInWithEmailPortal('admin', email, password);
      if (!outcome) return;
      handleOutcomeProfile(outcome.profile, outcome.needsSignUp);
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotOrSetPassword = async () => {
    setRoleMessage(null);
    setResetSuccess(null);
    clearAuthError();
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setRoleMessage(
        'Enter your administrator email address above, then click "Forgot / Set Password?".',
      );
      return;
    }
    setSendingReset(true);
    try {
      await sendAppPasswordReset(cleanEmail);
      setResetSuccess(
        `Password reset / setup email sent to ${cleanEmail}. Check your inbox to set or reset your password.`,
      );
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/invalid-email') {
        setRoleMessage('Enter a valid email address first.');
      } else if (code === 'auth/too-many-requests') {
        setRoleMessage('Too many requests. Wait a few minutes before requesting another email.');
      } else {
        setRoleMessage(
          err instanceof Error ? err.message : 'Unable to send password reset email.',
        );
      }
    } finally {
      setSendingReset(false);
    }
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-12 items-stretch bg-white">
      {/* Left institutional navy panel */}
      <section className="lg:col-span-5 bg-navy-900 text-white px-8 py-12 lg:px-14 lg:py-16 flex flex-col justify-between">
        <div>
          <div className="flex flex-col items-start gap-6">
            <BrandLogo src={settings.logoUrl} alt={settings.businessName} size="2xl" />
            <div>
              <h1 className="text-3xl font-semibold tracking-tight text-white">
                {settings.businessName}
              </h1>
              <div className="w-12 h-px bg-gold-400 my-3.5" />
              <p className="text-sm text-gold-400 tracking-wide">{settings.tagline}</p>
            </div>
          </div>

          <p className="text-sm text-slate-300 leading-relaxed mt-10 max-w-sm">
            Central administration for chit groups, individual and joint memberships, monthly
            auction calculations, manual collection records, and winner payouts.
          </p>
        </div>

        <div className="pt-10 mt-10 border-t border-white/10 text-xs text-slate-400">
          {settings.contactNumber || settings.email ? (
            <p>{[settings.contactNumber, settings.email].filter(Boolean).join(' · ')}</p>
          ) : (
            <p>Authorized personnel only</p>
          )}
        </div>
      </section>

      {/* Right login column */}
      <section className="lg:col-span-7 flex items-center justify-center px-6 py-12 sm:px-12 bg-[#F4F6F9]">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-8 sm:p-10">
          <div className="flex items-center gap-2 text-xs font-medium text-blue-700 mb-3">
            <ShieldCheck className="w-4 h-4" />
            <span>Admin Portal</span>
          </div>
          <h2 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Admin & Owner Log In
          </h2>
          <p className="text-sm text-slate-500 mt-2 leading-relaxed">
            Already registered as an Owner or Admin? Log in with Google or your email and password.
            The first account to sign in initializes Owner access.
          </p>

          <div className="mt-6 space-y-4">
            {authError && (
              <NoticeBanner tone="error" message={authError} onDismiss={clearAuthError} />
            )}
            {resetSuccess && (
              <NoticeBanner
                tone="success"
                message={resetSuccess}
                onDismiss={() => setResetSuccess(null)}
              />
            )}
            {roleMessage && (
              <NoticeBanner
                tone="warning"
                message={roleMessage}
                onDismiss={() => setRoleMessage(null)}
              />
            )}

            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2.5 px-5 py-3 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
            >
              <span>{submitting ? 'Signing in...' : 'Continue with Google'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t border-slate-200" />
              <span className="shrink mx-3 text-xs text-slate-400">or log in with email</span>
              <div className="flex-grow border-t border-slate-200" />
            </div>

            <form onSubmit={handleEmailSignIn} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Email Address
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="owner@example.com"
                  autoComplete="email"
                  required
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:border-blue-700"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Password</label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    autoComplete="current-password"
                    required
                    className="w-full px-3.5 py-2.5 pr-10 text-sm border border-slate-300 rounded-lg focus:border-blue-700"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <div className="mt-1.5 flex justify-end">
                  <button
                    type="button"
                    onClick={handleForgotOrSetPassword}
                    disabled={sendingReset || submitting}
                    className="text-xs font-medium text-blue-700 hover:text-blue-800 hover:underline underline-offset-2 disabled:opacity-60 cursor-pointer"
                  >
                    {sendingReset ? 'Sending password email...' : 'Forgot / Set Password?'}
                  </button>
                </div>
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full px-5 py-2.5 text-sm font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
              >
                {submitting ? 'Logging in...' : 'Log In with Email'}
              </button>
            </form>
          </div>

          <div className="mt-8 pt-6 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="text-slate-500">Chit subscriber or new member?</span>
            <Link
              to="/login"
              className="font-medium text-blue-700 hover:text-blue-800 hover:underline underline-offset-4 whitespace-nowrap"
            >
              Customer Log In / Sign Up
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
