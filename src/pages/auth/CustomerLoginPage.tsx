import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, UserCheck } from 'lucide-react';
import { BrandLogo } from '../../components/BrandLogo';
import { NoticeBanner } from '../../components/UiStates';
import { useAuth } from '../../contexts/AuthContext';

export function CustomerLoginPage() {
  const { profile, settings, loading, authError, clearAuthError, signInWithPortal } = useAuth();
  const [mode, setMode] = useState<'signin' | 'register'>('signin');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [registrationNote, setRegistrationNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!loading && profile) {
      if (profile.role === 'customer' && profile.status === 'active' && profile.customerId) {
        navigate('/customer', { replace: true });
      } else if (profile.role === 'customer' && profile.status === 'pending') {
        navigate('/customer/pending', { replace: true });
      }
    }
  }, [loading, profile, navigate]);

  const handleContinue = async () => {
    setNotice(null);
    clearAuthError();
    if (mode === 'register' && (!fullName.trim() || !phone.trim())) {
      setNotice('Enter your full name and phone number so the admin can verify your membership.');
      return;
    }

    setSubmitting(true);
    try {
      const synced = await signInWithPortal(
        'customer',
        mode === 'register'
          ? {
              fullName: fullName.trim(),
              phone: phone.trim(),
              registrationNote: registrationNote.trim(),
            }
          : undefined,
      );
      if (!synced) return;

      if (synced.role === 'owner' || synced.role === 'admin') {
        setNotice('This email is registered as an administrator. Sign in through the Admin Portal.');
        return;
      }
      if (synced.status === 'suspended') {
        setNotice('Your customer portal access is currently suspended. Please contact our office.');
        return;
      }
      if (synced.status === 'active' && synced.customerId) {
        navigate('/customer', { replace: true });
      } else {
        navigate('/customer/pending', { replace: true });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-12 items-stretch bg-white">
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
            Review your individual or shared joint chit memberships, monthly auction outcomes,
            recorded payments with uploaded receipts, and winner payout progress.
          </p>
        </div>

        <div className="pt-10 mt-10 border-t border-white/10 text-xs text-slate-400">
          {settings.contactNumber || settings.email ? (
            <p>{[settings.contactNumber, settings.email].filter(Boolean).join(' · ')}</p>
          ) : (
            <p>Read-only member statement portal</p>
          )}
        </div>
      </section>

      <section className="lg:col-span-7 flex items-center justify-center px-6 py-12 sm:px-12 bg-[#F4F6F9]">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-8 sm:p-10">
          <div className="flex items-center gap-2 text-xs font-medium text-blue-700 mb-3">
            <UserCheck className="w-4 h-4" />
            <span>Customer Portal</span>
          </div>
          <h2 className="text-2xl font-semibold text-slate-900 tracking-tight">
            {mode === 'signin' ? 'Member Sign In' : 'Link Using Phone Number'}
          </h2>
          <p className="text-sm text-slate-500 mt-2 leading-relaxed">
            {mode === 'signin'
              ? 'Sign in with the Google email registered with Sri Kumaran Chits for instant access to your assigned chit groups.'
              : 'Using a different Google email? Enter your registered mobile number to auto-link your member profile right away.'}
          </p>

          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg mt-6">
            <button
              type="button"
              onClick={() => {
                setMode('signin');
                setNotice(null);
              }}
              className={`py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                mode === 'signin'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setNotice(null);
              }}
              className={`py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                mode === 'register'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Match by Phone
            </button>
          </div>

          <div className="mt-5 space-y-4">
            {authError && (
              <NoticeBanner tone="error" message={authError} onDismiss={clearAuthError} />
            )}
            {notice && (
              <NoticeBanner tone="warning" message={notice} onDismiss={() => setNotice(null)} />
            )}

            {mode === 'register' && (
              <div className="space-y-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Full Name
                  </label>
                  <input
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Enter your name as enrolled"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:border-blue-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Phone Number
                  </label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="10-digit mobile number"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:border-blue-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Chit Group / Reference Note (Optional)
                  </label>
                  <input
                    type="text"
                    value={registrationNote}
                    onChange={(e) => setRegistrationNote(e.target.value)}
                    placeholder="e.g., Gold 3 Lakh Group, joint with spouse"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:border-blue-700"
                  />
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={handleContinue}
              disabled={submitting || loading}
              className="w-full inline-flex items-center justify-center gap-2.5 px-5 py-3 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
            >
              <span>
                {submitting
                  ? 'Please wait...'
                  : mode === 'signin'
                    ? 'Sign in with Google'
                    : 'Register with Google'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <div className="mt-8 pt-6 border-t border-slate-200 flex items-center justify-between text-sm">
            <span className="text-slate-500">Administrator?</span>
            <Link
              to="/admin/login"
              className="font-medium text-blue-700 hover:text-blue-800 hover:underline underline-offset-4 whitespace-nowrap"
            >
              Go to Admin Portal
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
