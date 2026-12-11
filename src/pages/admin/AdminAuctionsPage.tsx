import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Calendar } from 'lucide-react';
import { FinalizeAuctionModal } from '../../components/FinalizeAuctionModal';
import { Modal } from '../../components/Modal';
import { EmptyState, NoticeBanner, TableSkeleton } from '../../components/UiStates';
import { apiGet, apiPut } from '../../services/api';
import type { AuctionItem, ChitGroupItem, MembershipItem } from '../../types';
import {
  formatDate,
  formatINR,
  formatMembershipLabel,
  getStatusTextClass,
} from '../../utils/formatters';

export function AdminAuctionsPage() {
  const [groups, setGroups] = useState<ChitGroupItem[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'Scheduled' | 'Finalized'>('all');
  const [auctions, setAuctions] = useState<AuctionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [finalizeTarget, setFinalizeTarget] = useState<AuctionItem | null>(null);
  const [eligibleMembers, setEligibleMembers] = useState<MembershipItem[]>([]);

  const [editSched, setEditSched] = useState<AuctionItem | null>(null);
  const [schedDate, setSchedDate] = useState('');
  const [schedDueDate, setSchedDueDate] = useState('');
  const [schedRemarks, setSchedRemarks] = useState('');
  const [schedSaving, setSchedSaving] = useState(false);

  const loadGroups = useCallback(async () => {
    try {
      const res = await apiGet<{ chitGroups: ChitGroupItem[] }>(
        '/api/admin/chit-groups?includeArchived=false',
      );
      setGroups(res.chitGroups);
    } catch {
      // Handled by auction load banner
    }
  }, []);

  const loadAuctions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (selectedGroupId) params.set('chitGroupId', selectedGroupId);
      if (statusFilter !== 'all') params.set('status', statusFilter);
      const res = await apiGet<{ auctions: AuctionItem[] }>(
        `/api/admin/auctions?${params.toString()}`,
      );
      setAuctions(res.auctions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load monthly auctions.');
    } finally {
      setLoading(false);
    }
  }, [selectedGroupId, statusFilter]);

  useEffect(() => {
    void loadGroups();
  }, [loadGroups]);

  useEffect(() => {
    void loadAuctions();
  }, [loadAuctions]);

  const openFinalize = async (auction: AuctionItem) => {
    setError(null);
    try {
      const detail = await apiGet<{ memberships: MembershipItem[] }>(
        `/api/admin/chit-groups/${auction.chitGroupId}`,
      );
      setEligibleMembers(detail.memberships.filter((m) => m.status !== 'Withdrawn' && !m.hasWon));
      setFinalizeTarget(auction);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load eligible members.');
    }
  };

  const handleSaveSchedule = async (e: FormEvent) => {
    e.preventDefault();
    if (!editSched) return;
    setSchedSaving(true);
    try {
      await apiPut(`/api/admin/auctions/${editSched.id}/schedule`, {
        scheduledDate: schedDate,
        dueDate: schedDueDate,
        remarks: schedRemarks.trim(),
      });
      setSuccess(
        `Updated "${editSched.chitGroupName}" Month ${editSched.monthNumber} auction schedule.`,
      );
      setEditSched(null);
      await loadAuctions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update schedule.');
    } finally {
      setSchedSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <p className="text-sm text-slate-600">
        View the monthly auction schedule, record winning memberships, and lock decimal-safe
        calculation snapshots. Fixed 1.4% interest rate; second month and final month apply ₹0
        discount and ₹0 owner commission.
      </p>

      {error && <NoticeBanner tone="error" message={error} onDismiss={() => setError(null)} />}
      {success && <NoticeBanner tone="success" message={success} onDismiss={() => setSuccess(null)} />}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center gap-3">
          <select
            value={selectedGroupId}
            onChange={(e) => setSelectedGroupId(e.target.value)}
            className="px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white min-w-[220px]"
          >
            <option value="">All Active Chit Groups</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(['all', 'Scheduled', 'Finalized'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                  statusFilter === st ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                {st === 'all' ? 'All' : st}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <TableSkeleton rows={6} cols={8} />
        ) : auctions.length === 0 ? (
          <EmptyState
            title="No auctions found"
            description="Monthly auction rows are created automatically when you add a chit group."
            action={
              groups.length === 0 ? (
                <Link
                  to="/admin/chit-groups"
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                >
                  Create Chit Group
                </Link>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Chit Name</th>
                  <th className="py-3 px-4">Month</th>
                  <th className="py-3 px-4">Auction Date</th>
                  <th className="py-3 px-4">Winner</th>
                  <th className="py-3 px-4 text-right">Interest</th>
                  <th className="py-3 px-4 text-right">Discount</th>
                  <th className="py-3 px-4 text-right">Monthly Pay</th>
                  <th className="py-3 px-4 text-right">Cash in Hand</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-6 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auctions.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-6 font-medium text-slate-900 whitespace-nowrap">
                      <Link
                        to={`/admin/chit-groups/${a.chitGroupId}`}
                        className="hover:text-blue-700 hover:underline underline-offset-2"
                      >
                        {a.chitGroupName}
                      </Link>
                    </td>
                    <td className="py-3 px-4 text-slate-800 tabular-nums whitespace-nowrap">
                      Month {a.monthNumber}/{a.durationMonths}
                      {a.isSpecialMonth && (
                        <span className="text-xs text-gold-600 ml-1.5">· Special</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                      {formatDate(a.actualAuctionDate || a.scheduledDate)}
                    </td>
                    <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                      {a.status === 'Finalized'
                        ? `${formatMembershipLabel(a.winningMembershipNumber ?? 0)} · ${a.winningCustomersSnapshot ?? ''}`
                        : '—'}
                    </td>
                    <td className="py-3 px-4 text-right tabular-money text-slate-600 whitespace-nowrap">
                      {formatINR(a.preview.interestAmount)}
                    </td>
                    <td className="py-3 px-4 text-right tabular-money text-slate-600 whitespace-nowrap">
                      {formatINR(a.preview.discountAmount)}
                    </td>
                    <td className="py-3 px-4 text-right tabular-money font-medium text-slate-900 whitespace-nowrap">
                      {formatINR(a.preview.monthlyPayPerSlot)}
                    </td>
                    <td className="py-3 px-4 text-right tabular-money font-semibold text-emerald-700 whitespace-nowrap">
                      {formatINR(a.preview.cashInHand)}
                    </td>
                    <td className={`py-3 px-4 text-xs whitespace-nowrap ${getStatusTextClass(a.status)}`}>
                      {a.status}
                    </td>
                    <td className="py-3 px-6 text-right whitespace-nowrap">
                      {a.status === 'Scheduled' ? (
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setEditSched(a);
                              setSchedDate(a.scheduledDate);
                              setSchedDueDate(a.dueDate);
                              setSchedRemarks(a.remarks);
                            }}
                            aria-label="Edit auction schedule"
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md cursor-pointer"
                          >
                            <Calendar className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void openFinalize(a)}
                            className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
                          >
                            Record Winner
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">Finalized</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal
        open={Boolean(editSched)}
        onClose={() => setEditSched(null)}
        title={editSched ? `Edit Month ${editSched.monthNumber} Schedule` : 'Edit Schedule'}
        subtitle={editSched?.chitGroupName}
        maxWidth="md"
      >
        <form onSubmit={handleSaveSchedule} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Scheduled Auction Date
            </label>
            <input
              type="date"
              value={schedDate}
              onChange={(e) => setSchedDate(e.target.value)}
              required
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Monthly Payment Due Date
            </label>
            <input
              type="date"
              value={schedDueDate}
              onChange={(e) => setSchedDueDate(e.target.value)}
              required
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
            <input
              type="text"
              value={schedRemarks}
              onChange={(e) => setSchedRemarks(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-3 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setEditSched(null)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={schedSaving}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
            >
              {schedSaving ? 'Saving...' : 'Save Dates'}
            </button>
          </div>
        </form>
      </Modal>

      <FinalizeAuctionModal
        open={Boolean(finalizeTarget)}
        onClose={() => setFinalizeTarget(null)}
        onFinalized={() => {
          setSuccess('Auction finalized and snapshot saved.');
          void loadAuctions();
        }}
        auction={finalizeTarget}
        eligibleMemberships={eligibleMembers}
      />
    </div>
  );
}
