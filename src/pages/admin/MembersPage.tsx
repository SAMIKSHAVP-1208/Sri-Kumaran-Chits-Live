import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Pencil, Plus, Search, Trash2, UserCheck, UserX } from 'lucide-react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Modal } from '../../components/Modal';
import { EmptyState, NoticeBanner, TableSkeleton } from '../../components/UiStates';
import { ApiError, apiDelete, apiGet, apiPost, apiPut } from '../../services/api';
import type {
  ChitGroupItem,
  CustomerSummary,
  MembershipItem,
  PendingLoginItem,
} from '../../types';
import {
  formatDate,
  formatINR,
  formatMembershipLabel,
  getStatusTextClass,
} from '../../utils/formatters';

interface CustomerDetailResponse {
  customer: CustomerSummary;
  memberships: MembershipItem[];
  linkedAccounts: Array<{ id: string; email: string; status: string; createdAt: string }>;
  paymentsMade: Array<{
    id: string;
    chitGroupName: string;
    monthNumber: number;
    membershipNumber: number;
    amount: string;
    paymentDate: string;
    paymentMethod: string;
    referenceNumber: string;
  }>;
}

const EMPTY_FORM = {
  fullName: '',
  phone: '',
  email: '',
  address: '',
  nomineeName: '',
  nomineeContact: '',
  occupation: '',
  notes: '',
};

export function MembersPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const viewTab = searchParams.get('tab') === 'approvals' ? 'approvals' : 'directory';

  const [customers, setCustomers] = useState<CustomerSummary[]>([]);
  const [chitGroups, setChitGroups] = useState<ChitGroupItem[]>([]);
  const [pendingLogins, setPendingLogins] = useState<PendingLoginItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Add / Edit Customer modal
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<CustomerSummary | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [dupPhoneWarning, setDupPhoneWarning] = useState<string | null>(null);
  const [confirmDupPhone, setConfirmDupPhone] = useState(false);

  // Profile viewer modal
  const [viewingDetail, setViewingDetail] = useState<CustomerDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Toggle active confirmation
  const [toggleTarget, setToggleTarget] = useState<CustomerSummary | null>(null);
  const [toggleBusy, setToggleBusy] = useState(false);

  // Permanent delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<CustomerSummary | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  // Approve pending login modal
  const [approvingLogin, setApprovingLogin] = useState<PendingLoginItem | null>(null);
  const [approveMode, setApproveMode] = useState<'link' | 'create'>('link');
  const [linkCustomerId, setLinkCustomerId] = useState('');
  const [approveName, setApproveName] = useState('');
  const [approvePhone, setApprovePhone] = useState('');
  const [enrollGroupId, setEnrollGroupId] = useState('');
  const [enrollIsJoint, setEnrollIsJoint] = useState(false);
  const [enrollSlotNumber, setEnrollSlotNumber] = useState('');
  const [enrollGroupSlots, setEnrollGroupSlots] = useState<MembershipItem[]>([]);
  const [enrollSlotsLoading, setEnrollSlotsLoading] = useState(false);
  const [approveSaving, setApproveSaving] = useState(false);
  const [approveError, setApproveError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cRes, pRes, gRes] = await Promise.all([
        apiGet<{ customers: CustomerSummary[] }>(
          `/api/admin/customers?status=${statusFilter}&search=${encodeURIComponent(search.trim())}`,
        ),
        apiGet<{ pendingLogins: PendingLoginItem[] }>('/api/admin/pending-logins'),
        apiGet<{ chitGroups: ChitGroupItem[] }>('/api/admin/chit-groups?includeArchived=false'),
      ]);
      setCustomers(cRes.customers);
      setPendingLogins(pRes.pendingLogins);
      setChitGroups(gRes.chitGroups);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load members.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [loadData]);

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setDupPhoneWarning(null);
    setConfirmDupPhone(false);
    setFormOpen(true);
  };

  const openEdit = (c: CustomerSummary) => {
    setEditing(c);
    setForm({
      fullName: c.fullName,
      phone: c.phone,
      email: c.email ?? '',
      address: c.address,
      nomineeName: c.nomineeName,
      nomineeContact: c.nomineeContact,
      occupation: c.occupation,
      notes: c.notes,
    });
    setFormError(null);
    setDupPhoneWarning(null);
    setConfirmDupPhone(false);
    setFormOpen(true);
  };

  const openProfile = async (customerId: string) => {
    setDetailLoading(true);
    setViewingDetail(null);
    try {
      const data = await apiGet<CustomerDetailResponse>(`/api/admin/customers/${customerId}`);
      setViewingDetail(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load customer profile.');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleSaveCustomer = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      if (editing) {
        await apiPut(`/api/admin/customers/${editing.id}`, form);
        setSuccess(`Updated customer "${form.fullName.trim()}".`);
      } else {
        await apiPost('/api/admin/customers', { ...form, confirmDuplicate: confirmDupPhone });
        setSuccess(`Added customer "${form.fullName.trim()}" to the directory.`);
      }
      setFormOpen(false);
      await loadData();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'DUPLICATE_CUSTOMER_PHONE') {
        setDupPhoneWarning(err.message);
        return;
      }
      setFormError(err instanceof Error ? err.message : 'Unable to save customer.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmToggle = async () => {
    if (!toggleTarget) return;
    setToggleBusy(true);
    try {
      await apiPost(`/api/admin/customers/${toggleTarget.id}/toggle-active`);
      setSuccess(
        toggleTarget.isActive
          ? `Deactivated "${toggleTarget.fullName}". Any joint co-member retains full access to shared memberships.`
          : `Reactivated "${toggleTarget.fullName}".`,
      );
      setToggleTarget(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update customer status.');
      setToggleTarget(null);
    } finally {
      setToggleBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    setError(null);
    setSuccess(null);
    try {
      await apiDelete(`/api/members/${deleteTarget.id}`);
      setSuccess(
        `Permanently deleted "${deleteTarget.fullName}" from the member directory.`,
      );
      setDeleteTarget(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to permanently delete member.');
      setDeleteTarget(null);
    } finally {
      setDeleteBusy(false);
    }
  };

  useEffect(() => {
    if (!approvingLogin || !enrollGroupId) {
      setEnrollGroupSlots([]);
      setEnrollSlotNumber('');
      return;
    }
    let active = true;
    setEnrollSlotsLoading(true);
    apiGet<{ memberships: MembershipItem[] }>(`/api/admin/chit-groups/${enrollGroupId}`)
      .then((res) => {
        if (!active) return;
        setEnrollGroupSlots(res.memberships ?? []);
      })
      .catch(() => {
        if (active) setEnrollGroupSlots([]);
      })
      .finally(() => {
        if (active) setEnrollSlotsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [approvingLogin, enrollGroupId]);

  const selectedEnrollGroup = chitGroups.find((g) => g.id === enrollGroupId) ?? null;

  const eligibleEnrollSlots = (() => {
    if (!selectedEnrollGroup) return [] as Array<{ slotNumber: number; label: string; isHalfFilled: boolean }>;
    const bySlot = new Map(enrollGroupSlots.map((m) => [m.membershipNumber, m]));
    const list: Array<{ slotNumber: number; label: string; isHalfFilled: boolean }> = [];
    for (let n = 1; n <= selectedEnrollGroup.totalSlots; n++) {
      const existing = bySlot.get(n);
      const slotLabel = formatMembershipLabel(n);
      if (!existing) {
        list.push({ slotNumber: n, label: `${slotLabel} — Open`, isHalfFilled: false });
      } else if (
        enrollIsJoint &&
        existing.status !== 'Withdrawn' &&
        existing.customers.length === 1
      ) {
        list.push({
          slotNumber: n,
          label: `${slotLabel} — Joint 50/50 with ${existing.customers[0]?.fullName ?? 'Member'} (1/2 filled)`,
          isHalfFilled: true,
        });
      }
    }
    return list;
  })();

  useEffect(() => {
    if (!enrollGroupId || enrollSlotsLoading) return;
    if (eligibleEnrollSlots.length === 0) {
      setEnrollSlotNumber('');
      return;
    }
    const stillValid = eligibleEnrollSlots.some((s) => String(s.slotNumber) === enrollSlotNumber);
    if (!stillValid) {
      const preferred =
        (enrollIsJoint ? eligibleEnrollSlots.find((s) => s.isHalfFilled) : null) ??
        eligibleEnrollSlots[0];
      setEnrollSlotNumber(preferred ? String(preferred.slotNumber) : '');
    }
  }, [enrollGroupId, enrollIsJoint, enrollSlotsLoading, eligibleEnrollSlots, enrollSlotNumber]);

  const openApproveModal = (item: PendingLoginItem) => {
    setApprovingLogin(item);
    setApproveError(null);
    const match = customers.find(
      (c) =>
        (c.email && c.email.toLowerCase() === item.email.toLowerCase()) ||
        (item.phone && c.phone === item.phone),
    );
    if (match) {
      setApproveMode('link');
      setLinkCustomerId(match.id);
    } else if (customers.length > 0) {
      setApproveMode('link');
      setLinkCustomerId('');
    } else {
      setApproveMode('create');
      setLinkCustomerId('');
    }
    setApproveName(item.fullName);
    setApprovePhone(item.phone);
    setEnrollGroupId(item.requestedChitGroupId ?? '');
    setEnrollIsJoint(item.requestedSlotType === 'joint');
    setEnrollSlotNumber('');
  };

  const handleApproveSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!approvingLogin) return;
    setApproveSaving(true);
    setApproveError(null);
    try {
      const res = await apiPost<{
        enrolled?: { groupName: string; slotNumber: number } | null;
      }>(`/api/admin/pending-logins/${approvingLogin.id}/approve`, {
        createNewCustomer: approveMode === 'create',
        customerId: approveMode === 'link' ? linkCustomerId : undefined,
        fullName: approveName.trim(),
        phone: approvePhone.trim(),
        enrollChitGroupId: enrollGroupId || undefined,
        enrollIsJoint: enrollGroupId ? enrollIsJoint : undefined,
        enrollSlotNumber: enrollGroupId && enrollSlotNumber ? Number(enrollSlotNumber) : undefined,
      });
      setSuccess(
        res.enrolled
          ? `Approved ${approvingLogin.email} and enrolled into "${res.enrolled.groupName}" (${formatMembershipLabel(res.enrolled.slotNumber)}).`
          : `Approved customer login for ${approvingLogin.email}.`,
      );
      setApprovingLogin(null);
      await loadData();
    } catch (err) {
      setApproveError(err instanceof Error ? err.message : 'Unable to approve login.');
    } finally {
      setApproveSaving(false);
    }
  };

  const handleSuspendLogin = async (item: PendingLoginItem) => {
    try {
      await apiPost(`/api/admin/pending-logins/${item.id}/suspend`);
      setSuccess(`Suspended customer login ${item.email}.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to suspend login.');
    }
  };

  const pendingCount = pendingLogins.filter((p) => p.status === 'pending').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          <button
            type="button"
            onClick={() => setSearchParams({})}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              viewTab === 'directory'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Customer Directory ({customers.length})
          </button>
          <button
            type="button"
            onClick={() => setSearchParams({ tab: 'approvals' })}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              viewTab === 'approvals'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Portal Approvals{pendingCount > 0 ? ` (${pendingCount})` : ''}
          </button>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Add Customer
        </button>
      </div>

      {error && <NoticeBanner tone="error" message={error} onDismiss={() => setError(null)} />}
      {success && <NoticeBanner tone="success" message={success} onDismiss={() => setSuccess(null)} />}

      {viewTab === 'directory' ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, phone, email, or address..."
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:border-blue-700"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="all">All Customers</option>
              <option value="active">Active Only</option>
              <option value="inactive">Inactive Only</option>
            </select>
          </div>

          {loading ? (
            <TableSkeleton rows={5} cols={6} />
          ) : customers.length === 0 ? (
            <EmptyState
              title="No customer profiles found"
              description="Add customers once to the central directory and enroll them into one or more chit groups (individual or joint)."
              action={
                <button
                  type="button"
                  onClick={openCreate}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Add First Customer
                </button>
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                    <th className="py-3 px-6">Full Name</th>
                    <th className="py-3 px-4">Phone</th>
                    <th className="py-3 px-4">Email</th>
                    <th className="py-3 px-4">Nominee</th>
                    <th className="py-3 px-4 text-right">Memberships</th>
                    <th className="py-3 px-4">Portal / Status</th>
                    <th className="py-3 px-6 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {customers.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-6 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => void openProfile(c.id)}
                          className="font-medium text-slate-900 hover:text-blue-700 hover:underline underline-offset-2 cursor-pointer"
                        >
                          {c.fullName}
                        </button>
                      </td>
                      <td className="py-3.5 px-4 tabular-nums text-slate-700 whitespace-nowrap">
                        {c.phone}
                      </td>
                      <td className="py-3.5 px-4 text-slate-600 whitespace-nowrap">
                        {c.email || '—'}
                      </td>
                      <td className="py-3.5 px-4 text-slate-600 whitespace-nowrap">
                        {c.nomineeName || '—'}
                      </td>
                      <td className="py-3.5 px-4 text-right tabular-nums text-slate-700 whitespace-nowrap">
                        {c.membershipCount ?? 0}
                      </td>
                      <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                        <span className={c.isActive ? 'text-emerald-700 font-medium' : 'text-slate-500'}>
                          {c.isActive ? 'Active' : 'Inactive'}
                        </span>
                        {c.hasLinkedLogin && (
                          <span className="text-slate-400"> · Login linked</span>
                        )}
                      </td>
                      <td className="py-3.5 px-6 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void openProfile(c.id)}
                            className="px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded-md cursor-pointer"
                          >
                            View
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(c)}
                            title={`Edit ${c.fullName}`}
                            aria-label={`Edit ${c.fullName}`}
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setToggleTarget(c)}
                            title={c.isActive ? `Deactivate ${c.fullName}` : `Reactivate ${c.fullName}`}
                            aria-label={c.isActive ? `Deactivate ${c.fullName}` : `Reactivate ${c.fullName}`}
                            className="p-1.5 text-slate-500 hover:text-amber-700 hover:bg-slate-100 rounded-md cursor-pointer"
                          >
                            {c.isActive ? (
                              <UserX className="w-3.5 h-3.5" />
                            ) : (
                              <UserCheck className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(c)}
                            title={`Permanently delete ${c.fullName}`}
                            aria-label={`Delete ${c.fullName}`}
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-red-600 hover:text-red-700 hover:bg-red-50 rounded-md cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">
              Pending Customer Login Approvals
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Verify newly registered customers and link each login to the right customer profile.
              Customers receive strictly read-only portal access.
            </p>
          </div>
          {pendingLogins.length === 0 ? (
            <EmptyState
              title="No pending login requests"
              description="When customers register via the Customer Portal login screen, their verification requests will appear here for approval."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                    <th className="py-3 px-6">Name & Email</th>
                    <th className="py-3 px-4">Phone</th>
                    <th className="py-3 px-4">Requested Chit / Note</th>
                    <th className="py-3 px-4">Requested</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-6 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pendingLogins.map((item) => {
                    const slotLabel =
                      item.requestedSlotType === 'joint'
                        ? 'Joint (50/50) Slot'
                        : item.requestedSlotType === 'full'
                          ? 'Full Slot'
                          : null;
                    const typeLabel =
                      item.requestedChitGroupType === 'fixed'
                        ? 'Fixed'
                        : item.requestedChitGroupType === 'auction'
                          ? 'Auction'
                          : null;
                    return (
                    <tr key={item.id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-6 whitespace-nowrap">
                        <p className="font-medium text-slate-900">{item.fullName || '—'}</p>
                        <p className="text-xs text-slate-500">{item.email}</p>
                      </td>
                      <td className="py-3.5 px-4 tabular-nums text-slate-700 whitespace-nowrap">
                        {item.phone || '—'}
                      </td>
                      <td className="py-3.5 px-4 text-slate-600 max-w-sm">
                        {item.requestedChitGroupName ? (
                          <span className="inline-flex items-center px-2 py-0.5 text-xs font-medium rounded-md bg-blue-50 text-blue-800 border border-blue-200">
                            Requested: {item.requestedChitGroupName} (
                            {[typeLabel, slotLabel].filter(Boolean).join(' • ') || 'Full Slot'})
                          </span>
                        ) : slotLabel ? (
                          <span className="inline-flex items-center px-2 py-0.5 text-xs font-medium rounded-md bg-slate-100 text-slate-700 border border-slate-200">
                            Requested: Owner to assign ({slotLabel})
                          </span>
                        ) : null}
                        {item.registrationNote ? (
                          <p className="text-xs text-slate-500 mt-1 truncate">
                            {item.registrationNote}
                          </p>
                        ) : !item.requestedChitGroupName && !slotLabel ? (
                          '—'
                        ) : null}
                      </td>
                      <td className="py-3.5 px-4 text-slate-600 whitespace-nowrap">
                        {formatDate(item.createdAt)}
                      </td>
                      <td className={`py-3.5 px-4 text-xs capitalize whitespace-nowrap ${getStatusTextClass(item.status)}`}>
                        {item.status}
                      </td>
                      <td className="py-3.5 px-6 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openApproveModal(item)}
                            className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
                          >
                            Approve & Link
                          </button>
                          {item.status === 'pending' && (
                            <button
                              type="button"
                              onClick={() => void handleSuspendLogin(item)}
                              className="px-3 py-1.5 text-xs font-medium text-slate-600 border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                            >
                              Suspend
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Add / Edit Customer Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? `Edit ${editing.fullName}` : 'Add New Customer'}
        subtitle="Each person needs only one profile and can participate in multiple chit groups."
        maxWidth="lg"
      >
        <form onSubmit={handleSaveCustomer} className="space-y-4">
          {formError && (
            <NoticeBanner tone="error" message={formError} onDismiss={() => setFormError(null)} />
          )}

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
                onChange={(e) => {
                  setForm({ ...form, phone: e.target.value });
                  setDupPhoneWarning(null);
                  setConfirmDupPhone(false);
                }}
                required
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Email (Optional)
              </label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Occupation (Optional)
              </label>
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
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Nominee Contact
              </label>
              <input
                type="tel"
                value={form.nomineeContact}
                onChange={(e) => setForm({ ...form, nomineeContact: e.target.value })}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Notes (Optional)</label>
            <input
              type="text"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          {dupPhoneWarning && (
            <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 space-y-2">
              <p className="text-xs text-amber-900">{dupPhoneWarning}</p>
              <label className="flex items-center gap-2 text-xs font-medium text-amber-950 cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmDupPhone}
                  onChange={(e) => setConfirmDupPhone(e.target.checked)}
                />
                Confirm creating a separate customer profile with this phone number
              </label>
            </div>
          )}

          <div className="flex justify-end gap-3 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'Saving...' : editing ? 'Save Changes' : 'Add Customer'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Customer Profile Detail Modal */}
      <Modal
        open={detailLoading || Boolean(viewingDetail)}
        onClose={() => setViewingDetail(null)}
        title={viewingDetail?.customer.fullName ?? 'Customer Profile'}
        subtitle={viewingDetail ? `${viewingDetail.customer.phone}${viewingDetail.customer.email ? ` · ${viewingDetail.customer.email}` : ''}` : ''}
        maxWidth="2xl"
      >
        {detailLoading ? (
          <div className="py-12 text-center text-sm text-slate-500">Loading profile...</div>
        ) : viewingDetail ? (
          <div className="space-y-6 text-sm">
            <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-3 pb-5 border-b border-slate-200">
              <div>
                <dt className="text-xs text-slate-500">Status</dt>
                <dd className={viewingDetail.customer.isActive ? 'text-emerald-700 font-medium' : 'text-slate-500'}>
                  {viewingDetail.customer.isActive ? 'Active' : 'Inactive'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Occupation</dt>
                <dd className="text-slate-900">{viewingDetail.customer.occupation || '—'}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-xs text-slate-500">Address</dt>
                <dd className="text-slate-900">{viewingDetail.customer.address || '—'}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Nominee</dt>
                <dd className="text-slate-900">{viewingDetail.customer.nomineeName || '—'}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Nominee Contact</dt>
                <dd className="text-slate-900 tabular-nums">
                  {viewingDetail.customer.nomineeContact || '—'}
                </dd>
              </div>
              {viewingDetail.linkedAccounts.length > 0 && (
                <div className="sm:col-span-2">
                  <dt className="text-xs text-slate-500">Linked Portal Login(s)</dt>
                  <dd className="text-slate-900">
                    {viewingDetail.linkedAccounts
                      .map((a) => `${a.email} (${a.status})`)
                      .join(', ')}
                  </dd>
                </div>
              )}
            </dl>

            <div>
              <h4 className="text-xs font-semibold text-slate-700 mb-2.5">
                Chit Memberships ({viewingDetail.memberships.length})
              </h4>
              {viewingDetail.memberships.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Not enrolled in any chit group yet. Open a chit group to assign this customer to an
                  individual or joint slot.
                </p>
              ) : (
                <ul className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                  {viewingDetail.memberships.map((m) => {
                    const coMember = m.customers.find(
                      (c) => c.customerId !== viewingDetail.customer.id,
                    );
                    return (
                      <li key={m.id} className="px-4 py-3 flex items-center justify-between gap-4">
                        <div>
                          <Link
                            to={`/admin/chit-groups/${m.chitGroupId}`}
                            onClick={() => setViewingDetail(null)}
                            className="font-medium text-slate-900 hover:text-blue-700 hover:underline"
                          >
                            {m.chitGroupName}
                          </Link>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {formatMembershipLabel(m.membershipNumber)} ·{' '}
                            {formatINR(m.chitAmount)} ·{' '}
                            {coMember ? `Joint with ${coMember.fullName}` : 'Individual slot'}
                          </p>
                        </div>
                        <span className={`text-xs ${getStatusTextClass(m.status)}`}>
                          {m.status}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {viewingDetail.paymentsMade.length > 0 && (
              <div>
                <h4 className="text-xs font-semibold text-slate-700 mb-2.5">
                  Recent Payments Made Directly by {viewingDetail.customer.fullName}
                </h4>
                <table className="w-full text-xs border border-slate-200 rounded-lg overflow-hidden">
                  <thead>
                    <tr className="bg-slate-50 text-left text-slate-500 border-b border-slate-200">
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3">Chit Name</th>
                      <th className="py-2 px-3">Month</th>
                      <th className="py-2 px-3">Method</th>
                      <th className="py-2 px-3 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {viewingDetail.paymentsMade.map((p) => (
                      <tr key={p.id}>
                        <td className="py-2 px-3">{formatDate(p.paymentDate)}</td>
                        <td className="py-2 px-3 font-medium text-slate-900">{p.chitGroupName}</td>
                        <td className="py-2 px-3 tabular-nums">Month {p.monthNumber}</td>
                        <td className="py-2 px-3">{p.paymentMethod}</td>
                        <td className="py-2 px-3 text-right tabular-money font-medium">
                          {formatINR(p.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : null}
      </Modal>

      {/* Approve & Link Customer Login Modal */}
      <Modal
        open={Boolean(approvingLogin)}
        onClose={() => setApprovingLogin(null)}
        title="Approve Customer Portal Login"
        subtitle={approvingLogin ? approvingLogin.email : ''}
        maxWidth="lg"
      >
        <form onSubmit={handleApproveSubmit} className="space-y-4">
          {approveError && (
            <NoticeBanner
              tone="error"
              message={approveError}
              onDismiss={() => setApproveError(null)}
            />
          )}

          {approvingLogin && (approvingLogin.requestedChitGroupName || approvingLogin.requestedSlotType) && (
            <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 text-xs text-blue-900">
              <span className="font-semibold">Customer Request: </span>
              {approvingLogin.requestedChitGroupName
                ? `${approvingLogin.requestedChitGroupName} (${
                    approvingLogin.requestedChitGroupType === 'fixed' ? 'Fixed' : 'Auction'
                  } • ${approvingLogin.requestedSlotType === 'joint' ? 'Joint 50/50 Slot' : 'Full Slot'})`
                : `Let Owner assign (${
                    approvingLogin.requestedSlotType === 'joint' ? 'Joint 50/50 Slot' : 'Full Slot'
                  })`}
              {approvingLogin.registrationNote && (
                <p className="text-blue-800 mt-1">Note: {approvingLogin.registrationNote}</p>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setApproveMode('link')}
              className={`py-2 text-xs font-medium rounded-md cursor-pointer ${
                approveMode === 'link' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Link Existing Profile
            </button>
            <button
              type="button"
              onClick={() => setApproveMode('create')}
              className={`py-2 text-xs font-medium rounded-md cursor-pointer ${
                approveMode === 'create' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Create New Profile
            </button>
          </div>

          {approveMode === 'link' ? (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Select Customer Profile
              </label>
              <select
                value={linkCustomerId}
                onChange={(e) => setLinkCustomerId(e.target.value)}
                required
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Choose customer profile...</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.fullName} — {c.phone}
                    {c.email ? ` (${c.email})` : ''}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
                <input
                  type="text"
                  value={approveName}
                  onChange={(e) => setApproveName(e.target.value)}
                  required
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Phone Number
                </label>
                <input
                  type="tel"
                  value={approvePhone}
                  onChange={(e) => setApprovePhone(e.target.value)}
                  required
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>
          )}

          <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/70 space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-800 mb-1">
                Enroll into Chit Group (Optional)
              </label>
              <select
                value={enrollGroupId}
                onChange={(e) => {
                  setEnrollGroupId(e.target.value);
                  setEnrollSlotNumber('');
                }}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Approve portal access only (enroll later)</option>
                {chitGroups
                  .filter(
                    (g) =>
                      ['Upcoming', 'Registration Open', 'Active'].includes(g.status) ||
                      g.id === approvingLogin?.requestedChitGroupId,
                  )
                  .map((g) => {
                    const open = Math.max(0, g.totalSlots - g.filledSlots);
                    return (
                      <option key={g.id} value={g.id}>
                        {g.name} [{g.chitType === 'fixed' ? 'Fixed' : 'Auction'}] — {open} of{' '}
                        {g.totalSlots} slots open
                      </option>
                    );
                  })}
              </select>
            </div>

            {enrollGroupId && (
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Slot Share Type
                  </label>
                  <select
                    value={enrollIsJoint ? 'joint' : 'full'}
                    onChange={(e) => setEnrollIsJoint(e.target.value === 'joint')}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="full">Full Slot (100%)</option>
                    <option value="joint">Joint / Shared (50/50)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Slot Number
                  </label>
                  {enrollSlotsLoading ? (
                    <div className="px-3 py-2 text-xs text-slate-500 border border-slate-200 rounded-lg bg-white">
                      Checking slots...
                    </div>
                  ) : eligibleEnrollSlots.length === 0 ? (
                    <div className="px-3 py-2 text-xs text-amber-700 border border-amber-200 rounded-lg bg-amber-50">
                      No open slots for this option.
                    </div>
                  ) : (
                    <select
                      value={enrollSlotNumber}
                      onChange={(e) => setEnrollSlotNumber(e.target.value)}
                      required
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      {eligibleEnrollSlots.map((s) => (
                        <option key={s.slotNumber} value={String(s.slotNumber)}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setApprovingLogin(null)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                approveSaving ||
                (Boolean(enrollGroupId) && !enrollSlotsLoading && eligibleEnrollSlots.length === 0)
              }
              className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-60 cursor-pointer"
            >
              {approveSaving
                ? 'Approving...'
                : enrollGroupId
                  ? 'Approve & Enroll Customer'
                  : 'Approve & Link Account'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(toggleTarget)}
        onClose={() => setToggleTarget(null)}
        onConfirm={handleConfirmToggle}
        busy={toggleBusy}
        variant={toggleTarget?.isActive ? 'danger' : 'primary'}
        title={toggleTarget?.isActive ? 'Deactivate Customer' : 'Reactivate Customer'}
        message={
          toggleTarget?.isActive
            ? `Deactivate "${toggleTarget.fullName}"? Historical memberships and payments are preserved, and any joint co-member will retain full access to shared membership slots.`
            : `Reactivate "${toggleTarget?.fullName ?? ''}" in the customer directory?`
        }
        confirmLabel={toggleTarget?.isActive ? 'Deactivate' : 'Reactivate'}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        busy={deleteBusy}
        variant="danger"
        title="Delete Member Permanently"
        message={
          deleteTarget
            ? `Are you sure you want to permanently delete "${deleteTarget.fullName}"? This cannot be undone and will unlink any connected customer portal account. Members who are enrolled in a chit group or have payment records cannot be deleted until removed from their group.`
            : ''
        }
        confirmLabel="Delete Permanently"
      />
    </div>
  );
}
