import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Clock, LogOut, RefreshCw } from 'lucide-react';
import { BrandLogo } from '../../components/BrandLogo';
import { ChitGroupRequestSelector } from '../../components/ChitGroupRequestSelector';
import { NoticeBanner } from '../../components/UiStates';
import { useAuth } from '../../contexts/AuthContext';
import type { RequestedSlotType } from '../../types';

export function PendingApprovalPage() {
  const { profile, settings, submitPendingDetails, refreshProfile, signOutUser } = useAuth();
  const [fullName, setFullName] = useState(profile?.fullName ?? '');
  const [phone, setPhone] = useState(profile?.phone ?? '');
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(
    profile?.requestedChitGroupId ?? null,
  );
  const [selectedSlotType, setSelectedSlotType] = useState<RequestedSlotType>(
    profile?.requestedSlotType === 'joint' ? 'joint' : 'full',
  );
  const [note, setNote] = useState(profile?.registrationNote ?? '');
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (profile?.role === 'customer' && profile.status === 'active' && profile.customerId) {
      navigate('/customer', { replace: true });
    }
  }, [profile, navigate]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!fullName.trim() || !phone.trim()) {
      setMessage({ tone: 'error', text: 'Full name and phone number are required.' });
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      const updated = await submitPendingDetails({
        fullName: fullName.trim(),
        phone: phone.trim(),
        registrationNote: note.trim(),
        requestedChitGroupId: selectedGroupId,
        requestedSlotType: selectedSlotType,
      });
      if (updated?.status === 'active' && updated.customerId) {
        navigate('/customer', { replace: true });
        return;
      }
      setMessage({
        tone: 'success',
        text: 'No pre-registered member matched that email or phone yet. Your details are saved—once added by the administrator, refresh to enter automatically.',
      });
    } catch (err) {
      setMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to save details.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCheckStatus = async () => {
    setChecking(true);
    await refreshProfile();
    setChecking(false);
  };

  const handleSignOut = async () => {
    await signOutUser();
    navigate('/customer/login', { replace: true });
  };

  return (
    <div className="min-h-screen bg-[#F4F6F9] flex items-center justify-center p-6">
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-8 sm:p-10">
        <div className="flex items-center gap-4 pb-6 border-b border-slate-200">
          <BrandLogo src={settings.logoUrl} alt={settings.businessName} size="lg" />
          <div>
            <h1 className="text-lg font-semibold text-slate-900">{settings.businessName}</h1>
            <p className="text-xs text-slate-500">{settings.tagline}</p>
          </div>
        </div>

        <div className="mt-6">
          <div className="flex items-center gap-2 text-amber-700 text-sm font-medium">
            <Clock className="w-4 h-4" />
            <span>
              {profile?.status === 'suspended' ? 'Account Suspended' : 'Member Record Not Matched Yet'}
            </span>
          </div>
          <p className="text-sm text-slate-600 mt-2 leading-relaxed">
            {profile?.status === 'suspended'
              ? 'Your customer portal login has been suspended. Please contact our office for assistance.'
              : `Signed in as ${profile?.email ?? ''}. Enter the phone number registered with ${settings.businessName} below to link instantly, or ask the administrator to add your Google email to your member profile.`}
          </p>
        </div>

        {profile?.status !== 'suspended' && (
          <form onSubmit={handleSave} className="mt-6 space-y-4">
            {message && (
              <NoticeBanner
                tone={message.tone}
                message={message.text}
                onDismiss={() => setMessage(null)}
              />
            )}
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:border-blue-700"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Phone Number</label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                required
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:border-blue-700"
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
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Chit group name or co-member name"
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:border-blue-700"
              />
            </div>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'Saving...' : 'Update Verification Details'}
            </button>
          </form>
        )}

        <div className="mt-8 pt-5 border-t border-slate-200 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleCheckStatus}
            disabled={checking}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${checking ? 'animate-spin' : ''}`} />
            Refresh Status
          </button>
          <button
            type="button"
            onClick={handleSignOut}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      </div>
    </div>
  );
}
