import { useState, type FormEvent } from 'react';
import { CheckCircle2, Eye, EyeOff, KeyRound } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { linkAppPassword, sendAppPasswordReset } from '../lib/firebase';
import { NoticeBanner } from './UiStates';

export function SetAppPasswordCard() {
  const { firebaseUser } = useAuth();
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [sendingReset, setSendingReset] = useState(false);
  const [linkedNow, setLinkedNow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  if (!firebaseUser || !firebaseUser.email) return null;

  const isGoogleSignedIn = firebaseUser.providerData.some((p) => p.providerId === 'google.com');
  if (!isGoogleSignedIn) return null;

  const hasPasswordProvider =
    linkedNow || firebaseUser.providerData.some((p) => p.providerId === 'password');

  const handleLinkPassword = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (newPassword.length < 6) {
      setError('App password must be at least 6 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match. Enter the same app password in both fields.');
      return;
    }

    setSaving(true);
    try {
      await linkAppPassword(newPassword);
      setLinkedNow(true);
      setNewPassword('');
      setConfirmPassword('');
      setSuccess(
        `App password set for ${firebaseUser.email}. You can now log in using either Continue with Google or Email & Password.`,
      );
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/provider-already-linked' || code === 'auth/credential-already-in-use') {
        setLinkedNow(true);
        setError(
          'An email password is already linked to this account. Use "Send Password Reset Email" below to change it.',
        );
      } else if (code === 'auth/weak-password') {
        setError('Choose a stronger password (at least 6 characters).');
      } else if (code === 'auth/popup-closed-by-user') {
        setError('Google verification popup was closed before finishing. Please try again.');
      } else if (code === 'auth/popup-blocked') {
        setError('Popup was blocked by your browser. Allow popups to verify your Google session.');
      } else {
        setError(err instanceof Error ? err.message : 'Unable to set app password.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSendResetEmail = async () => {
    if (!firebaseUser.email) return;
    setError(null);
    setSuccess(null);
    setSendingReset(true);
    try {
      await sendAppPasswordReset(firebaseUser.email);
      setSuccess(
        `Password reset email sent to ${firebaseUser.email}. Check your inbox to update your password.`,
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to send password reset email.');
    } finally {
      setSendingReset(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-2xl space-y-4">
      <div className="flex items-start gap-3 pb-4 border-b border-slate-100">
        <div className="p-2 rounded-lg bg-blue-50 text-blue-700 shrink-0">
          <KeyRound className="w-4 h-4" />
        </div>
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Set App Password</h3>
          <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
            Logged in with Google as{' '}
            <span className="font-medium text-slate-700">{firebaseUser.email}</span>. Create a
            separate app password for Email & Password sign-in without affecting your Google login.
          </p>
        </div>
      </div>

      {error && <NoticeBanner tone="error" message={error} onDismiss={() => setError(null)} />}
      {success && (
        <NoticeBanner tone="success" message={success} onDismiss={() => setSuccess(null)} />
      )}

      {hasPasswordProvider ? (
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-lg bg-emerald-50/70 border border-emerald-200">
          <div className="flex items-center gap-2 text-xs text-emerald-900">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>
              App password is enabled for <span className="font-medium">{firebaseUser.email}</span>.
              Both Google and Email/Password login work.
            </span>
          </div>
          <button
            type="button"
            onClick={handleSendResetEmail}
            disabled={sendingReset}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
          >
            {sendingReset ? 'Sending...' : 'Send Reset Email'}
          </button>
        </div>
      ) : (
        <form onSubmit={handleLinkPassword} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                New App Password
              </label>
              <div className="relative">
                <input
                  type={showNewPassword ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Min. 6 characters"
                  minLength={6}
                  required
                  autoComplete="new-password"
                  className="w-full px-3.5 py-2 pr-10 text-sm border border-slate-300 rounded-lg focus:border-blue-700"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPassword((v) => !v)}
                  aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Confirm App Password
              </label>
              <input
                type={showNewPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                minLength={6}
                required
                autoComplete="new-password"
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:border-blue-700"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'Saving Password...' : 'Set App Password'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
