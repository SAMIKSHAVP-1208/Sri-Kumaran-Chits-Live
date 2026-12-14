import { useEffect, useState, type FormEvent } from 'react';
import { SetAppPasswordCard } from '../../components/SetAppPasswordCard';
import { NoticeBanner, TableSkeleton } from '../../components/UiStates';
import { useAuth } from '../../contexts/AuthContext';
import { apiGet, apiPut } from '../../services/api';
import type { CustomerSummary } from '../../types';

export function CustomerProfilePage() {
  const { refreshProfile } = useAuth();
  const [accountEmail, setAccountEmail] = useState('');
  const [form, setForm] = useState({
    fullName: '',
    phone: '',
    email: '',
    address: '',
    nomineeName: '',
    nomineeContact: '',
    occupation: '',
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    apiGet<{ customer: CustomerSummary; accountEmail: string }>('/api/customer/profile')
      .then((res) => {
        setAccountEmail(res.accountEmail);
        setForm({
          fullName: res.customer.fullName,
          phone: res.customer.phone,
          email: res.customer.email ?? '',
          address: res.customer.address,
          nomineeName: res.customer.nomineeName,
          nomineeContact: res.customer.nomineeContact,
          occupation: res.customer.occupation,
        });
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load profile.'))
      .finally(() => setLoading(false));
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      await apiPut('/api/customer/profile', form);
      await refreshProfile();
      setSuccess('Your profile information has been updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update profile.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl max-w-2xl">
        <TableSkeleton rows={5} cols={2} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <form
        onSubmit={handleSubmit}
        className="bg-white border border-slate-200 rounded-xl p-6 max-w-2xl space-y-5"
      >
        <div className="pb-4 border-b border-slate-100">
          <h2 className="text-base font-semibold text-slate-900">Personal & Nominee Details</h2>
          <p className="text-xs text-slate-500 mt-0.5">Sign-in account: {accountEmail}</p>
        </div>

        {error && <NoticeBanner tone="error" message={error} onDismiss={() => setError(null)} />}
        {success && <NoticeBanner tone="success" message={success} onDismiss={() => setSuccess(null)} />}

        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
            <input
              type="text"
              value={form.fullName}
              onChange={(e) => setForm({ ...form, fullName: e.target.value })}
              required
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Phone Number</label>
            <input
              type="tel"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              required
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Contact Email (Optional)
            </label>
            <input
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Occupation</label>
            <input
              type="text"
              value={form.occupation}
              onChange={(e) => setForm({ ...form, occupation: e.target.value })}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Address</label>
          <textarea
            rows={2}
            value={form.address}
            onChange={(e) => setForm({ ...form, address: e.target.value })}
            className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Nominee Name</label>
            <input
              type="text"
              value={form.nomineeName}
              onChange={(e) => setForm({ ...form, nomineeName: e.target.value })}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Nominee Contact</label>
            <input
              type="tel"
              value={form.nomineeContact}
              onChange={(e) => setForm({ ...form, nomineeContact: e.target.value })}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <div className="pt-4 border-t border-slate-100 flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-60 cursor-pointer"
          >
            {saving ? 'Saving...' : 'Update Profile'}
          </button>
        </div>
      </form>

      <SetAppPasswordCard />
    </div>
  );
}
