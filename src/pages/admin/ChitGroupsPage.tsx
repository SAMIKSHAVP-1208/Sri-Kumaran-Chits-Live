import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Archive, Pencil, Plus, RotateCcw, Search, Trash2 } from 'lucide-react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Modal } from '../../components/Modal';
import { EmptyState, NoticeBanner, TableSkeleton } from '../../components/UiStates';
import { useAuth } from '../../contexts/AuthContext';
import { apiDelete, apiGet, apiPost, apiPut } from '../../services/api';
import type { ChitGroupItem, ChitStatus, ChitType } from '../../types';
import { calculateAuction, calculateMemberShare } from '../../utils/chitCalculations';
import { formatDate, formatINR, getStatusTextClass, todayISO } from '../../utils/formatters';

const STATUSES: ChitStatus[] = ['Upcoming', 'Registration Open', 'Active', 'Completed', 'Closed'];

export function ChitGroupsPage() {
  const { settings } = useAuth();
  const [groups, setGroups] = useState<ChitGroupItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [includeArchived, setIncludeArchived] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ChitGroupItem | null>(null);
  const [form, setForm] = useState({
    name: '',
    chitType: 'auction' as ChitType,
    chitAmount: '',
    durationMonths: '15',
    totalSlots: '15',
    startDate: todayISO(),
    auctionDay: '5',
    monthlyDueDay: '10',
    ownerCommission: '2000',
    status: 'Upcoming' as ChitStatus,
    notes: '',
  });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [confirmAction, setConfirmAction] = useState<{
    type: 'archive' | 'restore' | 'delete';
    group: ChitGroupItem;
  } | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const loadGroups = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiGet<{ chitGroups: ChitGroupItem[] }>(
        `/api/admin/chit-groups?includeArchived=${includeArchived}`,
      );
      setGroups(data.chitGroups);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load chit groups.');
    } finally {
      setLoading(false);
    }
  }, [includeArchived]);

  useEffect(() => {
    void loadGroups();
  }, [loadGroups]);

  const openCreate = () => {
    setEditing(null);
    setForm({
      name: '',
      chitType: 'auction',
      chitAmount: '',
      durationMonths: '15',
      totalSlots: '15',
      startDate: todayISO(),
      auctionDay: '5',
      monthlyDueDay: '10',
      ownerCommission: String(Number(settings.defaultOwnerCommission || 2000)),
      status: 'Upcoming',
      notes: '',
    });
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (g: ChitGroupItem) => {
    setEditing(g);
    setForm({
      name: g.name,
      chitType: g.chitType === 'fixed' ? 'fixed' : 'auction',
      chitAmount: String(Number(g.chitAmount)),
      durationMonths: String(g.durationMonths),
      totalSlots: String(g.totalSlots),
      startDate: g.startDate,
      auctionDay: String(g.auctionDay),
      monthlyDueDay: String(g.monthlyDueDay),
      ownerCommission: String(Number(g.ownerCommission)),
      status: g.status,
      notes: g.notes,
    });
    setFormError(null);
    setModalOpen(true);
  };

  const month1Preview = useMemo(() => {
    try {
      const amt = Number(form.chitAmount);
      const dur = Number(form.durationMonths);
      const slots = Number(form.totalSlots);
      const comm = form.chitType === 'fixed' ? 0 : Number(form.ownerCommission || 0);
      if (amt > 0 && Number.isInteger(dur) && dur >= 1 && Number.isInteger(slots) && slots >= 1 && comm >= 0) {
        return calculateAuction({
          chitAmount: form.chitAmount,
          totalSlots: slots,
          durationMonths: dur,
          monthNumber: 1,
          ownerCommission: form.chitType === 'fixed' ? '0' : form.ownerCommission || '0',
          chitType: form.chitType,
        });
      }
    } catch {
      // Ignore incomplete form input
    }
    return null;
  }, [form.chitAmount, form.durationMonths, form.totalSlots, form.ownerCommission, form.chitType]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        chitType: form.chitType,
        chitAmount: form.chitAmount,
        durationMonths: Number(form.durationMonths),
        totalSlots: Number(form.totalSlots),
        startDate: form.startDate,
        auctionDay: Number(form.auctionDay),
        monthlyDueDay: Number(form.monthlyDueDay),
        ownerCommission: form.chitType === 'fixed' ? '0' : form.ownerCommission,
        status: form.status,
        notes: form.notes.trim(),
      };
      if (editing) {
        await apiPut(`/api/admin/chit-groups/${editing.id}`, payload);
        setSuccess(`Updated chit group "${payload.name}".`);
      } else {
        await apiPost('/api/admin/chit-groups', payload);
        setSuccess(
          `Created ${payload.chitType === 'fixed' ? 'fixed payment' : 'auction-based'} chit group "${payload.name}" with ${payload.durationMonths} monthly entries scheduled.`,
        );
      }
      setModalOpen(false);
      await loadGroups();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save chit group.');
    } finally {
      setSaving(false);
    }
  };

  const executeConfirm = async () => {
    if (!confirmAction) return;
    setActionBusy(true);
    setError(null);
    try {
      const { type, group } = confirmAction;
      if (type === 'archive') {
        await apiPost(`/api/admin/chit-groups/${group.id}/archive`, { isArchived: true });
        setSuccess(`Archived "${group.name}".`);
      } else if (type === 'restore') {
        await apiPost(`/api/admin/chit-groups/${group.id}/archive`, { isArchived: false });
        setSuccess(`Restored "${group.name}".`);
      } else {
        await apiDelete(`/api/admin/chit-groups/${group.id}`);
        setSuccess(`Deleted unused chit group "${group.name}".`);
      }
      setConfirmAction(null);
      await loadGroups();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
      setConfirmAction(null);
    } finally {
      setActionBusy(false);
    }
  };

  const filtered = groups.filter((g) => {
    if (statusFilter !== 'all' && g.status !== statusFilter) return false;
    if (search.trim() && !g.name.toLowerCase().includes(search.trim().toLowerCase())) return false;
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-sm text-slate-600">
            Manage auction-based and fixed payment chit groups, monthly schedules, and slot
            enrollments.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          New Chit Group
        </button>
      </div>

      {error && <NoticeBanner tone="error" message={error} onDismiss={() => setError(null)} />}
      {success && <NoticeBanner tone="success" message={success} onDismiss={() => setSuccess(null)} />}

      {/* Filter toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[220px]">
            <div className="relative flex-1 max-w-xs">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by chit name..."
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:border-blue-700"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="all">All Statuses</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(e) => setIncludeArchived(e.target.checked)}
              className="rounded border-slate-300"
            />
            Show archived
          </label>
        </div>

        {loading ? (
          <TableSkeleton rows={5} cols={7} />
        ) : filtered.length === 0 ? (
          <EmptyState
            title={groups.length === 0 ? 'No chit groups yet' : 'No matching chit groups'}
            description={
              groups.length === 0
                ? 'Create a chit group using a unique name. Its monthly auction schedule is generated automatically.'
                : 'Try adjusting your search or status filter.'
            }
            action={
              groups.length === 0 ? (
                <button
                  type="button"
                  onClick={openCreate}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Create First Chit Group
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Chit Name</th>
                  <th className="py-3 px-4 text-right">Chit Amount</th>
                  <th className="py-3 px-4 text-right">Duration</th>
                  <th className="py-3 px-4 text-right">Membership Slots</th>
                  <th className="py-3 px-4 text-right">Commission</th>
                  <th className="py-3 px-4">Start Date</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((g) => (
                  <tr key={g.id} className="hover:bg-slate-50/70">
                    <td className="py-3.5 px-6 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <Link
                          to={`/admin/chit-groups/${g.id}`}
                          className="font-medium text-slate-900 hover:text-blue-700 hover:underline underline-offset-2"
                        >
                          {g.name}
                        </Link>
                        <span
                          className={`text-[11px] font-medium px-1.5 py-0.5 rounded border ${
                            g.chitType === 'fixed'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-slate-50 text-slate-600 border-slate-200'
                          }`}
                        >
                          {g.chitType === 'fixed' ? 'Fixed' : 'Auction'}
                        </span>
                        {g.isArchived && (
                          <span className="text-xs text-slate-400">· Archived</span>
                        )}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-right tabular-money text-slate-900 whitespace-nowrap">
                      {formatINR(g.chitAmount)}
                    </td>
                    <td className="py-3.5 px-4 text-right tabular-nums text-slate-700 whitespace-nowrap">
                      {g.durationMonths} mo · {g.finalizedAuctions} done
                    </td>
                    <td className="py-3.5 px-4 text-right tabular-nums text-slate-700 whitespace-nowrap">
                      {g.filledSlots} / {g.totalSlots}
                      {g.individualCustomerCount > g.filledSlots && (
                        <span className="text-xs text-slate-400 ml-1">
                          ({g.individualCustomerCount} people)
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right tabular-money text-slate-700 whitespace-nowrap">
                      {g.chitType === 'fixed' ? '—' : formatINR(g.ownerCommission)}
                    </td>
                    <td className="py-3.5 px-4 text-slate-600 whitespace-nowrap">
                      {formatDate(g.startDate)}
                    </td>
                    <td className={`py-3.5 px-4 text-xs whitespace-nowrap ${getStatusTextClass(g.status)}`}>
                      {g.status}
                    </td>
                    <td className="py-3.5 px-6 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <Link
                          to={`/admin/chit-groups/${g.id}`}
                          className="px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded-md transition-colors"
                        >
                          Open
                        </Link>
                        <button
                          type="button"
                          onClick={() => openEdit(g)}
                          aria-label={`Edit ${g.name}`}
                          className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        {g.isArchived ? (
                          <button
                            type="button"
                            onClick={() => setConfirmAction({ type: 'restore', group: g })}
                            aria-label={`Restore ${g.name}`}
                            className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-slate-100 rounded-md cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmAction({ type: 'archive', group: g })}
                            aria-label={`Archive ${g.name}`}
                            className="p-1.5 text-slate-500 hover:text-amber-700 hover:bg-slate-100 rounded-md cursor-pointer"
                          >
                            <Archive className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {g.filledSlots === 0 && g.finalizedAuctions === 0 && (
                          <button
                            type="button"
                            onClick={() => setConfirmAction({ type: 'delete', group: g })}
                            aria-label={`Delete ${g.name}`}
                            className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create / Edit Chit Group Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit ${editing.name}` : 'Create New Chit Group'}
        subtitle="Use a unique chit name. Historical finalized auction snapshots are never altered by edits."
        maxWidth="xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          {formError && (
            <NoticeBanner tone="error" message={formError} onDismiss={() => setFormError(null)} />
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Chit Name (Unique)</label>
            <input
              type="text"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
              placeholder="e.g., 2LAKHS-CHIT_GROUP"
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:border-blue-700"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Chit Type</label>
            <div className="grid sm:grid-cols-2 gap-2.5">
              {(
                [
                  {
                    value: 'auction',
                    title: 'Auction-Based Chit',
                    desc: 'Monthly bidding determines dividend and payable amount.',
                  },
                  {
                    value: 'fixed',
                    title: 'Fixed Payment Chit',
                    desc: 'No bidding. Equal monthly installment (Chit Amount ÷ Duration).',
                  },
                ] as const
              ).map((option) => {
                const selected = form.chitType === option.value;
                const locked = Boolean(editing && editing.finalizedAuctions > 0);
                return (
                  <button
                    key={option.value}
                    type="button"
                    disabled={locked}
                    onClick={() => setForm({ ...form, chitType: option.value })}
                    className={`text-left p-3 rounded-lg border transition-colors ${
                      selected
                        ? 'border-blue-700 bg-blue-50/70 text-slate-900'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                    } ${locked ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
                  >
                    <span className="block text-sm font-medium">{option.title}</span>
                    <span className="block text-xs text-slate-500 mt-0.5">{option.desc}</span>
                  </button>
                );
              })}
            </div>
            {editing && editing.finalizedAuctions > 0 && (
              <p className="text-[11px] text-slate-500 mt-1">
                Chit type is locked once at least one month has been finalized.
              </p>
            )}
          </div>

          <div className="grid sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Chit Amount (₹)</label>
              <input
                type="number"
                step="0.01"
                min="1"
                value={form.chitAmount}
                onChange={(e) => setForm({ ...form, chitAmount: e.target.value })}
                disabled={Boolean(editing && editing.finalizedAuctions > 0)}
                required
                placeholder="300000"
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg tabular-money disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Duration (Months)
              </label>
              <input
                type="number"
                min="1"
                max="120"
                value={form.durationMonths}
                onChange={(e) => setForm({ ...form, durationMonths: e.target.value })}
                disabled={Boolean(editing)}
                required
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg tabular-nums disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Membership Slots
              </label>
              <input
                type="number"
                min="1"
                max="500"
                value={form.totalSlots}
                onChange={(e) => setForm({ ...form, totalSlots: e.target.value })}
                disabled={Boolean(editing && editing.finalizedAuctions > 0)}
                required
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg tabular-nums disabled:bg-slate-100"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Start Date</label>
              <input
                type="date"
                value={form.startDate}
                onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                disabled={Boolean(editing)}
                required
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {form.chitType === 'fixed' ? 'Payout Day (1–28)' : 'Auction Day (1–28)'}
              </label>
              <input
                type="number"
                min="1"
                max="28"
                value={form.auctionDay}
                onChange={(e) => setForm({ ...form, auctionDay: e.target.value })}
                required
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Monthly Due Day (1–28)
              </label>
              <input
                type="number"
                min="1"
                max="28"
                value={form.monthlyDueDay}
                onChange={(e) => setForm({ ...form, monthlyDueDay: e.target.value })}
                required
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
              />
            </div>
          </div>

          {form.chitType === 'fixed' ? (
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                <select
                  value={form.status}
                  onChange={(e) => setForm({ ...form, status: e.target.value as ChitStatus })}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Bidding / Commission
                </label>
                <input
                  type="text"
                  value="None (Fixed monthly installment)"
                  readOnly
                  disabled
                  className="w-full px-3.5 py-2 text-sm border border-slate-200 rounded-lg bg-slate-100 text-slate-600"
                />
              </div>
            </div>
          ) : (
            <div className="grid sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Owner Commission (₹)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.ownerCommission}
                  onChange={(e) => setForm({ ...form, ownerCommission: e.target.value })}
                  required
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg tabular-money"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Interest Rate (Fixed)
                </label>
                <input
                  type="text"
                  value="1.4%"
                  readOnly
                  disabled
                  className="w-full px-3.5 py-2 text-sm border border-slate-200 rounded-lg bg-slate-100 text-slate-600 tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                <select
                  value={form.status}
                  onChange={(e) => setForm({ ...form, status: e.target.value as ChitStatus })}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Notes (Optional)</label>
            <textarea
              rows={2}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          {month1Preview && (
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
              {form.chitType === 'fixed' ? (
                <>
                  <p className="text-xs font-semibold text-slate-700 mb-2">
                    Fixed Payment Schedule Preview ({form.durationMonths} months · {form.totalSlots} slots)
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div>
                      <span className="text-slate-500 block">Fixed Installment / Slot</span>
                      <span className="tabular-money font-semibold text-blue-700 text-sm">
                        {formatINR(month1Preview.monthlyPayPerSlot)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Joint Slot Share (50/50)</span>
                      <span className="tabular-money font-medium text-slate-900 text-sm">
                        {formatINR(calculateMemberShare(month1Preview.monthlyPayPerSlot, true))} each
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Fixed Monthly Payout</span>
                      <span className="tabular-money font-semibold text-emerald-700 text-sm">
                        {formatINR(month1Preview.cashInHand)}
                      </span>
                    </div>
                  </div>
                  <p className="text-xs text-slate-500 mt-2">
                    No monthly auction bidding. Each month records which slot received the fixed payout.
                  </p>
                </>
              ) : (
                <>
                  <p className="text-xs font-semibold text-slate-700 mb-2">
                    Month 1 Default Calculation Preview (1.4% fixed · {form.totalSlots} slots)
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div>
                      <span className="text-slate-500 block">Interest</span>
                      <span className="tabular-money font-medium text-slate-900">
                        {formatINR(month1Preview.interestAmount)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Discount</span>
                      <span className="tabular-money font-medium text-slate-900">
                        {formatINR(month1Preview.discountAmount)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Monthly Pay / Slot</span>
                      <span className="tabular-money font-semibold text-blue-700">
                        {formatINR(month1Preview.monthlyPayPerSlot)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Cash in Hand</span>
                      <span className="tabular-money font-semibold text-emerald-700">
                        {formatINR(month1Preview.cashInHand)}
                      </span>
                    </div>
                  </div>
                  <p className="text-xs text-slate-500 mt-2">
                    You can also upload WhatsApp auction proof when finalizing each month to auto-fill custom bids and dividend.
                  </p>
                </>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Chit Group'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmAction)}
        onClose={() => setConfirmAction(null)}
        onConfirm={executeConfirm}
        busy={actionBusy}
        variant={confirmAction?.type === 'delete' ? 'danger' : 'primary'}
        title={
          confirmAction?.type === 'delete'
            ? 'Delete Chit Group'
            : confirmAction?.type === 'restore'
              ? 'Restore Chit Group'
              : 'Archive Chit Group'
        }
        message={
          confirmAction?.type === 'delete'
            ? `Permanently delete "${confirmAction.group.name}"? Only groups without memberships or financial records can be deleted.`
            : confirmAction?.type === 'restore'
              ? `Restore "${confirmAction?.group.name}" to the active chit groups list?`
              : `Archive "${confirmAction?.group.name}"? All historical auctions, memberships, payments, and payouts will be preserved safely.`
        }
        confirmLabel={
          confirmAction?.type === 'delete'
            ? 'Delete'
            : confirmAction?.type === 'restore'
              ? 'Restore'
              : 'Archive'
        }
      />
    </div>
  );
}
