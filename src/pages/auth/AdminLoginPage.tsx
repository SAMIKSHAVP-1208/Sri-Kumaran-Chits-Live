import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import { BrandLogo } from '../../components/BrandLogo';
import { NoticeBanner } from '../../components/UiStates';
import { useAuth } from '../../contexts/AuthContext';

export function AdminLoginPage() {
  const { profile, settings, loading, authError, clearAuthError, signInWithPortal } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const [roleMessage, setRoleMessage] = useState<string | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!loading && profile) {
      if ((profile.role === 'owner' || profile.role === 'admin') && profile.status === 'active') {
        navigate('/admin', { replace: true });
      }
    }
  }, [loading, profile, navigate]);

  const handleSignIn = async () => {
    setSubmitting(true);
    setRoleMessage(null);
    clearAuthError();
    try {
      const synced = await signInWithPortal('admin');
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
    } finally {
      setSubmitting(false);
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
            <p>
              {[settings.contactNumber, settings.email].filter(Boolean).join(' · ')}
            </p>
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
            Sign in to Admin Dashboard
          </h2>
          <p className="text-sm text-slate-500 mt-2 leading-relaxed">
            Use your authorized owner or administrator Google account. The first account to sign in
            initializes Owner access.
          </p>

          <div className="mt-6 space-y-4">
            {authError && (
              <NoticeBanner tone="error" message={authError} onDismiss={clearAuthError} />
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
              onClick={handleSignIn}
              disabled={submitting || loading}
              className="w-full inline-flex items-center justify-center gap-2.5 px-5 py-3 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
            >
              <span>{submitting ? 'Signing in...' : 'Continue with Google'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <div className="mt-8 pt-6 border-t border-slate-200 flex items-center justify-between text-sm">
            <span className="text-slate-500">Chit subscriber?</span>
            <Link
              to="/customer/login"
              className="font-medium text-blue-700 hover:text-blue-800 hover:underline underline-offset-4 whitespace-nowrap"
            >
              Go to Customer Portal
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
