import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { BrandLogo } from '../../components/BrandLogo';
import { SetAppPasswordCard } from '../../components/SetAppPasswordCard';
import { NoticeBanner, TableSkeleton } from '../../components/UiStates';
import { useAuth } from '../../contexts/AuthContext';
import { apiDelete, apiGet, apiPost, apiPut, uploadAdminFile } from '../../services/api';
import type { AdminAccountItem, AuditLogItem, BusinessSettings } from '../../types';
import { DEFAULT_LOGO_PATH, formatDateTime, getStatusTextClass } from '../../utils/formatters';

interface SettingsResponse {
  settings: BusinessSettings;
  admins: AdminAccountItem[];
  auditLogs: AuditLogItem[];
}

export function AdminSettingsPage() {
  const { profile, refreshSettings } = useAuth();
  const isOwner = profile?.role === 'owner';

  const [section, setSection] = useState<'business' | 'admins' | 'application' | 'audit'>(
    'business',
  );
  const [loading, setLoading] = useState(true);
  const [admins, setAdmins] = useState<AdminAccountItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [form, setForm] = useState({
    businessName: 'Sri Kumaran Chits',
    tagline: 'Trust Today. Wealth Tomorrow.',
    logoFileId: null as string | null,
    logoUrl: DEFAULT_LOGO_PATH,
    address: '',
    contactNumber: '',
    email: '',
    defaultOwnerCommission: '2000',
  });
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState<'admin' | 'owner'>('admin');
  const [inviting, setInviting] = useState(false);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiGet<SettingsResponse>('/api/admin/settings');
      setForm({
        businessName: res.settings.businessName,
        tagline: res.settings.tagline,
        logoFileId: res.settings.logoFileId,
        logoUrl: res.settings.logoUrl,
        address: res.settings.address,
        contactNumber: res.settings.contactNumber,
        email: res.settings.email,
        defaultOwnerCommission: String(Number(res.settings.defaultOwnerCommission)),
      });
      setAdmins(res.admins);
      setAuditLogs(res.auditLogs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleLogoUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingLogo(true);
    setError(null);
    try {
      const uploaded = await uploadAdminFile(file, 'logo');
      setForm((prev) => ({ ...prev, logoFileId: uploaded.id, logoUrl: uploaded.url }));
      setSuccess('Logo uploaded. Click Save Settings to apply it across both portals.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload logo.');
    } finally {
      setUploadingLogo(false);
      e.target.value = '';
    }
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      await apiPut('/api/admin/settings', {
        businessName: form.businessName.trim(),
        tagline: form.tagline.trim(),
        logoFileId: form.logoFileId,
        address: form.address.trim(),
        contactNumber: form.contactNumber.trim(),
        email: form.email.trim(),
        defaultOwnerCommission: form.defaultOwnerCommission,
      });
      await refreshSettings();
      await loadSettings();
      setSuccess('Settings saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleInviteAdmin = async (e: FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    setInviting(true);
    setError(null);
    setSuccess(null);
    try {
      await apiPost('/api/admin/settings/admins', {
        email: inviteEmail.trim(),
        fullName: inviteName.trim(),
        role: inviteRole,
      });
      setInviteEmail('');
      setInviteName('');
      setInviteRole('admin');
      setSuccess('Administrator access authorized.');
      await loadSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to authorize admin.');
    } finally {
      setInviting(false);
    }
  };

  const handleUpdateAdmin = async (
    id: string,
    patch: { role?: 'owner' | 'admin'; status?: 'active' | 'suspended' },
  ) => {
    setError(null);
    try {
      await apiPut(`/api/admin/settings/admins/${id}`, patch);
      setSuccess('Admin account updated.');
      await loadSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update admin account.');
    }
  };

  const handleRevokeInvite = async (id: string) => {
    setError(null);
    try {
      await apiDelete(`/api/admin/settings/invitations/${id}`);
      setSuccess('Admin invitation revoked.');
      await loadSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to revoke invitation.');
    }
  };

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl">
        <TableSkeleton rows={5} cols={3} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 overflow-x-auto">
        <nav className="flex items-center gap-6 min-w-max">
          {[
            { id: 'business', label: 'Business Settings' },
            { id: 'admins', label: 'Admin Accounts' },
            { id: 'application', label: 'Application Settings' },
            { id: 'audit', label: 'Audit Trail' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id as typeof section)}
              className={`py-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                section === tab.id
                  ? 'border-blue-700 text-blue-700'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      </div>

      {error && <NoticeBanner tone="error" message={error} onDismiss={() => setError(null)} />}
      {success && <NoticeBanner tone="success" message={success} onDismiss={() => setSuccess(null)} />}

      {section === 'business' && (
        <div className="space-y-6">
          <form
            onSubmit={handleSaveSettings}
            className="bg-white border border-slate-200 rounded-xl p-6 max-w-2xl space-y-5"
          >
            <div className="flex flex-wrap items-center gap-5 pb-5 border-b border-slate-100">
              <div className="p-2 bg-navy-900 rounded-full">
                <BrandLogo src={form.logoUrl} alt={form.businessName} size="xl" />
              </div>
              <div className="space-y-2">
                <p className="text-sm font-medium text-slate-900">Official Business Logo</p>
                <p className="text-xs text-slate-500">
                  Displayed inside a clean circular mask without a white box or extra border.
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="px-3.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer">
                    {uploadingLogo ? 'Uploading...' : 'Replace Logo'}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleLogoUpload}
                      disabled={uploadingLogo}
                      className="hidden"
                    />
                  </label>
                  {form.logoFileId && (
                    <button
                      type="button"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          logoFileId: null,
                          logoUrl: DEFAULT_LOGO_PATH,
                        }))
                      }
                      className="text-xs text-slate-500 hover:text-slate-900 underline cursor-pointer"
                    >
                      Restore default emblem
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Business Name</label>
                <input
                  type="text"
                  value={form.businessName}
                  onChange={(e) => setForm({ ...form, businessName: e.target.value })}
                  required
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Tagline</label>
                <input
                  type="text"
                  value={form.tagline}
                  onChange={(e) => setForm({ ...form, tagline: e.target.value })}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Contact Number
                </label>
                <input
                  type="tel"
                  value={form.contactNumber}
                  onChange={(e) => setForm({ ...form, contactNumber: e.target.value })}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Business Email
                </label>
                <input
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Office Address</label>
              <textarea
                rows={2}
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div className="max-w-xs">
              <label className="block text-xs font-medium text-slate-700 mb-1">Currency</label>
              <input
                type="text"
                value="INR (₹ Indian Rupee)"
                disabled
                className="w-full px-3.5 py-2 text-sm border border-slate-200 rounded-lg bg-slate-100 text-slate-600"
              />
            </div>

            <div className="pt-4 border-t border-slate-100 flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-60 cursor-pointer"
              >
                {saving ? 'Saving...' : 'Save Business Settings'}
              </button>
            </div>
          </form>

          <SetAppPasswordCard />
        </div>
      )}

      {section === 'admins' && (
        <div className="space-y-6">
          {isOwner ? (
            <form
              onSubmit={handleInviteAdmin}
              className="bg-white border border-slate-200 rounded-xl p-6 max-w-3xl space-y-4"
            >
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Authorize New Administrator
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Pre-authorize a Google email address as Admin or Owner. Access activates when they
                  sign in at the Admin Portal.
                </p>
              </div>
              <div className="grid sm:grid-cols-3 gap-3">
                <input
                  type="email"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  required
                  placeholder="Google email address"
                  className="px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
                <input
                  type="text"
                  value={inviteName}
                  onChange={(e) => setInviteName(e.target.value)}
                  placeholder="Full name (optional)"
                  className="px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as 'admin' | 'owner')}
                  className="px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="admin">Admin</option>
                  <option value="owner">Owner</option>
                </select>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={inviting}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-60 cursor-pointer"
                >
                  {inviting ? 'Authorizing...' : 'Authorize Account'}
                </button>
              </div>
            </form>
          ) : (
            <NoticeBanner
              tone="info"
              message="Only the Owner account can add, modify, or suspend authorized administrators."
            />
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden max-w-4xl">
            <div className="px-6 py-4 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">Authorized Accounts</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                    <th className="py-3 px-6">Name & Email</th>
                    <th className="py-3 px-4">Role</th>
                    <th className="py-3 px-4">Status</th>
                    {isOwner && <th className="py-3 px-6 text-right">Manage</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {admins.map((a) => (
                    <tr key={`${a.type}-${a.id}`}>
                      <td className="py-3.5 px-6 whitespace-nowrap">
                        <p className="font-medium text-slate-900">{a.fullName}</p>
                        <p className="text-xs text-slate-500">{a.email}</p>
                      </td>
                      <td className="py-3.5 px-4 capitalize text-slate-700 whitespace-nowrap">
                        {a.role}
                      </td>
                      <td className={`py-3.5 px-4 text-xs capitalize whitespace-nowrap ${getStatusTextClass(a.status)}`}>
                        {a.type === 'invitation' ? 'Invited (awaiting sign-in)' : a.status}
                      </td>
                      {isOwner && (
                        <td className="py-3.5 px-6 text-right whitespace-nowrap">
                          {a.type === 'invitation' ? (
                            <button
                              type="button"
                              onClick={() => void handleRevokeInvite(a.id)}
                              className="text-xs font-medium text-red-700 hover:underline cursor-pointer"
                            >
                              Revoke
                            </button>
                          ) : (
                            <div className="inline-flex items-center gap-3">
                              <select
                                value={a.role}
                                onChange={(e) =>
                                  void handleUpdateAdmin(a.id, {
                                    role: e.target.value as 'owner' | 'admin',
                                  })
                                }
                                className="px-2.5 py-1 text-xs border border-slate-200 rounded-md bg-white"
                              >
                                <option value="admin">Admin</option>
                                <option value="owner">Owner</option>
                              </select>
                              <button
                                type="button"
                                onClick={() =>
                                  void handleUpdateAdmin(a.id, {
                                    status: a.status === 'active' ? 'suspended' : 'active',
                                  })
                                }
                                className="text-xs font-medium text-slate-600 hover:text-slate-900 underline cursor-pointer"
                              >
                                {a.status === 'active' ? 'Suspend' : 'Reactivate'}
                              </button>
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {section === 'application' && (
        <form
          onSubmit={handleSaveSettings}
          className="bg-white border border-slate-200 rounded-xl p-6 max-w-2xl space-y-5"
        >
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Global Interest Rate (Locked)
            </label>
            <input
              type="text"
              value="1.4%"
              readOnly
              disabled
              className="w-full max-w-xs px-3.5 py-2 text-sm border border-slate-200 rounded-lg bg-slate-100 text-slate-700 tabular-nums"
            />
            <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
              The global interest rate is fixed at 1.4% across all chit groups and cannot be edited
              through standard settings. Second month and final month auctions always use ₹0
              discount and ₹0 owner commission.
            </p>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Default Owner Commission (₹)
            </label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={form.defaultOwnerCommission}
              onChange={(e) => setForm({ ...form, defaultOwnerCommission: e.target.value })}
              required
              className="w-full max-w-xs px-3.5 py-2 text-sm border border-slate-300 rounded-lg tabular-money"
            />
            <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
              Pre-filled when creating a new chit group (default ₹2,000). Can be overridden
              individually per chit group without modifying historical finalized auctions.
            </p>
          </div>

          <div className="pt-4 border-t border-slate-100 flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Application Settings'}
            </button>
          </div>
        </form>
      )}

      {section === 'audit' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">Recent Audit Log</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Records the latest 50 administrative actions across groups, memberships, auctions,
              payments, payouts, and settings.
            </p>
          </div>
          {auditLogs.length === 0 ? (
            <p className="p-8 text-center text-sm text-slate-500">No activity recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                    <th className="py-3 px-6">Time</th>
                    <th className="py-3 px-4">Performed By</th>
                    <th className="py-3 px-6">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {auditLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-3 px-6 text-xs text-slate-500 whitespace-nowrap tabular-nums">
                        {formatDateTime(log.createdAt)}
                      </td>
                      <td className="py-3 px-4 text-xs font-medium text-slate-800 whitespace-nowrap">
                        {log.actorName}
                      </td>
                      <td className="py-3 px-6 text-xs text-slate-700 leading-relaxed">
                        {log.summary}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
