import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Eye, EyeOff, LogIn, UserPlus } from 'lucide-react';
import { BrandLogo } from '../../components/BrandLogo';
import { ChitGroupRequestSelector } from '../../components/ChitGroupRequestSelector';
import { FullPageLoader } from '../../components/FullPageLoader';
import { NoticeBanner } from '../../components/UiStates';
import { useAuth } from '../../contexts/AuthContext';
import { sendAppPasswordReset } from '../../lib/firebase';
import type { RequestedSlotType, UserProfile } from '../../types';

type AuthTab = 'login' | 'signup';

export function CustomerLoginPage() {
  const {
    firebaseUser,
    profile,
    settings,
    loading,
    authError,
    clearAuthError,
    signInWithPortal,
    signInWithEmailPortal,
    signUpWithEmailPortal,
    completeCurrentUserSignUp,
    signOutUser,
  } = useAuth();

  const [searchParams] = useSearchParams();
  const initialTab: AuthTab = searchParams.get('tab') === 'signup' ? 'signup' : 'login';

  const [tab, setTab] = useState<AuthTab>(initialTab);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [selectedSlotType, setSelectedSlotType] = useState<RequestedSlotType>('full');
  const [registrationNote, setRegistrationNote] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [sendingReset, setSendingReset] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'success' | 'info' | 'warning'; text: string } | null>(
    null,
  );
  const navigate = useNavigate();

  // If user is already authenticated in Firebase without a completed profile (e.g., redirected from Log In),
  // pre-fill their name/email cleanly.
  useEffect(() => {
    if (!loading && firebaseUser && !profile) {
      if (firebaseUser.email && !email) setEmail(firebaseUser.email);
      if (firebaseUser.displayName && !fullName) setFullName(firebaseUser.displayName);
    }
  }, [loading, firebaseUser, profile, email, fullName]);

  useEffect(() => {
    if (!loading && profile) {
      if ((profile.role === 'owner' || profile.role === 'admin') && profile.status === 'active') {
        navigate('/admin', { replace: true });
      } else if (profile.role === 'customer' && profile.status === 'active' && profile.customerId) {
        navigate('/customer', { replace: true });
      } else if (profile.role === 'customer' && profile.status === 'pending') {
        navigate('/customer/pending', { replace: true });
      }
    }
  }, [loading, profile, navigate]);

  if (loading) {
    return <FullPageLoader />;
  }

  const routeSyncedProfile = (synced: UserProfile | null) => {
    if (!synced) return;
    if ((synced.role === 'owner' || synced.role === 'admin') && synced.status === 'active') {
      navigate('/admin', { replace: true });
      return;
    }
    if (synced.status === 'suspended') {
      setNotice({
        tone: 'warning',
        text: 'Your customer portal access is currently suspended. Please contact our office.',
      });
      return;
    }
    if (synced.status === 'active' && synced.customerId) {
      navigate('/customer', { replace: true });
    } else {
      navigate('/customer/pending', { replace: true });
    }
  };

  const guideToSignUp = (unregisteredEmail?: string, displayName?: string) => {
    if (unregisteredEmail) setEmail(unregisteredEmail);
    if (displayName && !fullName.trim()) setFullName(displayName);
    setTab('signup');
    setNotice({
      tone: 'info',
      text: `${unregisteredEmail ? `"${unregisteredEmail}" is not registered yet.` : 'This email is not registered yet.'} Complete Sign Up below with your Full Name and Phone Number to request portal approval from the Owner.`,
    });
  };

  const handleGoogleLogin = async () => {
    setNotice(null);
    clearAuthError();
    setSubmitting(true);
    try {
      const outcome = await signInWithPortal('customer', { intent: 'login' });
      if (!outcome) return;
      if (outcome.needsSignUp) {
        guideToSignUp(outcome.email, outcome.displayName);
        return;
      }
      routeSyncedProfile(outcome.profile);
    } finally {
      setSubmitting(false);
    }
  };

  const handleEmailLogin = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    clearAuthError();
    if (!email.trim() || !password) {
      setNotice({ tone: 'warning', text: 'Enter your registered email address and password.' });
      return;
    }
    setSubmitting(true);
    try {
      const outcome = await signInWithEmailPortal('customer', email, password);
      if (!outcome) return;
      if (outcome.needsSignUp) {
        guideToSignUp(outcome.email, outcome.displayName);
        return;
      }
      routeSyncedProfile(outcome.profile);
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotOrSetPassword = async () => {
    setNotice(null);
    clearAuthError();
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setNotice({
        tone: 'warning',
        text: 'Enter your email address above, then click "Forgot / Set Password?" to receive a password email.',
      });
      return;
    }
    setSendingReset(true);
    try {
      await sendAppPasswordReset(cleanEmail);
      setNotice({
        tone: 'success',
        text: `Password reset / setup email sent to ${cleanEmail}. Check your inbox (and spam folder) to set or reset your password.`,
      });
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/user-not-found') {
        guideToSignUp(cleanEmail);
      } else if (code === 'auth/invalid-email') {
        setNotice({ tone: 'warning', text: 'Enter a valid email address first.' });
      } else if (code === 'auth/too-many-requests') {
        setNotice({
          tone: 'warning',
          text: 'Too many requests. Wait a few minutes before requesting another password email.',
        });
      } else {
        setNotice({
          tone: 'warning',
          text: err instanceof Error ? err.message : 'Unable to send password reset email.',
        });
      }
    } finally {
      setSendingReset(false);
    }
  };

  const handleCompleteVerifiedSignUp = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    clearAuthError();
    if (!fullName.trim() || !phone.trim()) {
      setNotice({
        tone: 'warning',
        text: 'Enter your full name and phone number so the Owner can verify and approve your access.',
      });
      return;
    }
    setSubmitting(true);
    try {
      const synced = await completeCurrentUserSignUp({
        fullName: fullName.trim(),
        phone: phone.trim(),
        registrationNote: registrationNote.trim(),
        requestedChitGroupId: selectedGroupId,
        requestedSlotType: selectedSlotType,
      });
      routeSyncedProfile(synced);
    } catch (err) {
      setNotice({
        tone: 'warning',
        text: err instanceof Error ? err.message : 'Unable to complete sign-up request.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleEmailSignUp = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    clearAuthError();
    if (!fullName.trim() || !phone.trim()) {
      setNotice({
        tone: 'warning',
        text: 'Full name and phone number are required so the Owner can verify your membership.',
      });
      return;
    }
    if (!email.trim() || !password) {
      setNotice({
        tone: 'warning',
        text: 'Enter an email address and password (at least 6 characters) to sign up.',
      });
      return;
    }
    if (password.length < 6) {
      setNotice({
        tone: 'warning',
        text: 'Password must be at least 6 characters long.',
      });
      return;
    }
    setSubmitting(true);
    try {
      const outcome = await signUpWithEmailPortal({
        email: email.trim(),
        password,
        fullName: fullName.trim(),
        phone: phone.trim(),
        registrationNote: registrationNote.trim(),
        requestedChitGroupId: selectedGroupId,
        requestedSlotType: selectedSlotType,
      });
      if (!outcome) return;
      if (outcome.switchToLoginWithEmail) {
        setEmail(outcome.switchToLoginWithEmail);
        setTab('login');
        setNotice({
          tone: 'info',
          text: `"${outcome.switchToLoginWithEmail}" is already registered. Please log in below to access your portal.`,
        });
        return;
      }
      routeSyncedProfile(outcome.profile);
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignUp = async () => {
    setNotice(null);
    clearAuthError();
    if (!fullName.trim() || !phone.trim()) {
      setNotice({
        tone: 'warning',
        text: 'Enter your Full Name and Phone Number above before clicking Sign up with Google.',
      });
      return;
    }
    setSubmitting(true);
    try {
      const outcome = await signInWithPortal('customer', {
        intent: 'signup',
        fullName: fullName.trim(),
        phone: phone.trim(),
        registrationNote: registrationNote.trim(),
        requestedChitGroupId: selectedGroupId,
        requestedSlotType: selectedSlotType,
      });
      if (!outcome) return;
      routeSyncedProfile(outcome.profile);
    } finally {
      setSubmitting(false);
    }
  };

  const hasPendingFirebaseSession = Boolean(firebaseUser && !profile);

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
        </div>

        <div className="pt-10 mt-10 border-t border-white/10 text-xs text-slate-400">
          {settings.contactNumber || settings.email ? (
            <p>{[settings.contactNumber, settings.email].filter(Boolean).join(' · ')}</p>
          ) : (
            <p>Sri Kumaran Chits · Secure Member & Owner Portal</p>
          )}
        </div>
      </section>

      {/* Right auth card */}
      <section className="lg:col-span-7 flex items-center justify-center px-6 py-10 sm:px-12 bg-[#F4F6F9]">
        <div
          className={`w-full ${tab === 'signup' ? 'max-w-lg' : 'max-w-md'} bg-white border border-slate-200 rounded-xl p-8 sm:p-10 transition-all`}
        >
          {/* Clear Log In vs. Sign Up Tabs */}
          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'login'}
              onClick={() => {
                setTab('login');
                setNotice(null);
                clearAuthError();
              }}
              className={`inline-flex items-center justify-center gap-1.5 py-2.5 text-sm font-semibold rounded-md transition-colors cursor-pointer ${
                tab === 'login'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LogIn className="w-4 h-4" />
              Log In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'signup'}
              onClick={() => {
                setTab('signup');
                setNotice(null);
                clearAuthError();
              }}
              className={`inline-flex items-center justify-center gap-1.5 py-2.5 text-sm font-semibold rounded-md transition-colors cursor-pointer ${
                tab === 'signup'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <UserPlus className="w-4 h-4" />
              Sign Up
            </button>
          </div>

          <div className="mt-6">
            <h2 className="text-2xl font-semibold text-slate-900 tracking-tight">
              {tab === 'login' ? 'Log In to Your Portal' : 'Request Customer Access'}
            </h2>
            <p className="text-sm text-slate-500 mt-1.5 leading-relaxed">
              {tab === 'login'
                ? 'Already registered? Log in to access your portal.'
                : 'New customer? Sign up to request portal approval from the Owner.'}
            </p>
          </div>

          <div className="mt-5 space-y-4">
            {authError && (
              <NoticeBanner tone="error" message={authError} onDismiss={clearAuthError} />
            )}
            {notice && (
              <NoticeBanner
                tone={notice.tone}
                message={notice.text}
                onDismiss={() => setNotice(null)}
              />
            )}

            {tab === 'login' ? (
              <div className="space-y-4">
                <button
                  type="button"
                  onClick={handleGoogleLogin}
                  disabled={submitting}
                  className="w-full inline-flex items-center justify-center gap-2.5 px-5 py-3 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
                >
                  <span>{submitting ? 'Logging in...' : 'Continue with Google'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <div className="relative flex items-center py-1">
                  <div className="flex-grow border-t border-slate-200" />
                  <span className="shrink mx-3 text-xs text-slate-400">
                    or log in with email & password
                  </span>
                  <div className="flex-grow border-t border-slate-200" />
                </div>

                <form onSubmit={handleEmailLogin} className="space-y-3.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Email Address
                    </label>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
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
            ) : hasPendingFirebaseSession ? (
              <form onSubmit={handleCompleteVerifiedSignUp} className="space-y-4">
                <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 text-emerald-900 font-medium truncate">
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span className="truncate">{firebaseUser?.email}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void signOutUser();
                      setNotice(null);
                    }}
                    className="text-slate-600 hover:text-slate-900 underline shrink-0 cursor-pointer"
                  >
                    Switch account
                  </button>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Full Name <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Enter your full name"
                    required
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:border-blue-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Phone Number <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="10-digit mobile number"
                    required
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:border-blue-700"
                  />
                </div>
                <ChitGroupRequestSelector
                  selectedGroupId={selectedGroupId}
                  onSelectGroup={setSelectedGroupId}
                  selectedSlotType={selectedSlotType}
                  onSelectSlotType={setSelectedSlotType}
                />

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Reference Note (Optional)
                  </label>
                  <input
                    type="text"
                    value={registrationNote}
                    onChange={(e) => setRegistrationNote(e.target.value)}
                    placeholder="e.g., Joint with family member or preferred slot"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:border-blue-700"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
                >
                  <span>{submitting ? 'Submitting...' : 'Submit Sign Up Request'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            ) : (
              <div className="space-y-4">
                <form onSubmit={handleEmailSignUp} className="space-y-3.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Full Name <span className="text-red-600">*</span>
                    </label>
                    <input
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Enter your full name"
                      autoComplete="name"
                      required
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:border-blue-700"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Phone Number <span className="text-red-600">*</span>
                    </label>
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="10-digit mobile number"
                      autoComplete="tel"
                      required
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:border-blue-700"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Email Address <span className="text-red-600">*</span>
                    </label>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      autoComplete="email"
                      required
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:border-blue-700"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Password <span className="text-red-600">*</span>
                    </label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Create a password (min. 6 characters)"
                        autoComplete="new-password"
                        minLength={6}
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
                  </div>
                  <ChitGroupRequestSelector
                    selectedGroupId={selectedGroupId}
                    onSelectGroup={setSelectedGroupId}
                    selectedSlotType={selectedSlotType}
                    onSelectSlotType={setSelectedSlotType}
                  />

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Reference Note (Optional)
                    </label>
                    <input
                      type="text"
                      value={registrationNote}
                      onChange={(e) => setRegistrationNote(e.target.value)}
                      placeholder="e.g., Joint with spouse or preferred slot"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:border-blue-700"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    <span>{submitting ? 'Creating Account...' : 'Sign Up with Email'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>

                <div className="relative flex items-center py-0.5">
                  <div className="flex-grow border-t border-slate-200" />
                  <span className="shrink mx-3 text-xs text-slate-400">or</span>
                  <div className="flex-grow border-t border-slate-200" />
                </div>

                <button
                  type="button"
                  onClick={handleGoogleSignUp}
                  disabled={submitting}
                  className="w-full px-5 py-2.5 text-sm font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {submitting ? 'Please wait...' : 'Sign up with Google'}
                </button>
              </div>
            )}
          </div>

          <div className="mt-8 pt-6 border-t border-slate-200 flex items-center justify-between text-sm">
            <span className="text-slate-500">First-time Owner setup?</span>
            <Link
              to="/admin/login"
              className="font-medium text-blue-700 hover:text-blue-800 hover:underline underline-offset-4 whitespace-nowrap"
            >
              Admin Portal
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
