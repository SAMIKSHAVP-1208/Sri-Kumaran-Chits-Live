import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Calendar, FileUp, Pencil } from 'lucide-react';
import { FinalizeAuctionModal } from '../../components/FinalizeAuctionModal';
import { Modal } from '../../components/Modal';
import { ReassignRecipientModal } from '../../components/ReassignRecipientModal';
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
  const [finalizeProofFile, setFinalizeProofFile] = useState<File | null>(null);
  const [eligibleMembers, setEligibleMembers] = useState<MembershipItem[]>([]);
  const [reassignTarget, setReassignTarget] = useState<AuctionItem | null>(null);
  const [reassignMemberships, setReassignMemberships] = useState<MembershipItem[]>([]);

  const quickUploadAuctionRef = useRef<AuctionItem | null>(null);
  const quickFileInputRef = useRef<HTMLInputElement | null>(null);

  const [editSched, setEditSched] = useState<AuctionItem | null>(null);
  const [schedDate, setSchedDate] = useState('');
  const [schedDueDate, setSchedDueDate] = useState('');
  const [schedRemarks, setSchedRemarks] = useState('');
  const [schedSaving, setSchedSaving] = useState(false);

  const selectedGroup = groups.find((g) => g.id === selectedGroupId) ?? null;
  const isFixedOnlyView = selectedGroup?.chitType === 'fixed';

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
      setError(err instanceof Error ? err.message : 'Unable to load monthly schedule.');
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

  const openFinalize = async (auction: AuctionItem, initialFile: File | null = null) => {
    setError(null);
    try {
      const detail = await apiGet<{ memberships: MembershipItem[] }>(
        `/api/admin/chit-groups/${auction.chitGroupId}`,
      );
      setEligibleMembers(detail.memberships.filter((m) => m.status !== 'Withdrawn' && !m.hasWon));
      setFinalizeProofFile(initialFile);
      setFinalizeTarget(auction);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load eligible members.');
    }
  };

  const openReassignRecipient = async (auction: AuctionItem) => {
    setError(null);
    try {
      const detail = await apiGet<{ memberships: MembershipItem[] }>(
        `/api/admin/chit-groups/${auction.chitGroupId}`,
      );
      setReassignMemberships(detail.memberships);
      setReassignTarget(auction);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load slot members.');
    }
  };

  const triggerQuickProofUpload = (auction: AuctionItem) => {
    quickUploadAuctionRef.current = auction;
    quickFileInputRef.current?.click();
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
        `Updated "${editSched.chitGroupName}" Month ${editSched.monthNumber} schedule.`,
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
      <input
        ref={quickFileInputRef}
        type="file"
        accept="image/*,.pdf,.txt"
        onChange={(e) => {
          const file = e.target.files?.[0] ?? null;
          e.target.value = '';
          const target = quickUploadAuctionRef.current;
          quickUploadAuctionRef.current = null;
          if (file && target) {
            void openFinalize(target, file);
          }
        }}
        className="hidden"
      />

      <p className="text-sm text-slate-600">
        {isFixedOnlyView
          ? 'Monthly Payout Schedule calculated with the fixed 1.4% monthly formula (₹0 discount & commission on Month 2 and the final month). Record which slot received each month’s payout.'
          : 'View monthly auction and fixed payout schedules. For auction-based groups, upload a WhatsApp screenshot, PDF, or text file to auto-fill bids and winning member.'}
      </p>

      {error && <NoticeBanner tone="error" message={error} onDismiss={() => setError(null)} />}
      {success && <NoticeBanner tone="success" message={success} onDismiss={() => setSuccess(null)} />}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center gap-3">
          <select
            value={selectedGroupId}
            onChange={(e) => setSelectedGroupId(e.target.value)}
            className="px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white min-w-[240px]"
          >
            <option value="">All Active Chit Groups</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name} ({g.chitType === 'fixed' ? 'Fixed' : 'Auction'})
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
          <TableSkeleton rows={6} cols={9} />
        ) : auctions.length === 0 ? (
          <EmptyState
            title="No monthly entries found"
            description="Monthly rows are created automatically when you add a chit group."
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
                  <th className="py-3 px-4">{isFixedOnlyView ? 'Payout Date' : 'Date'}</th>
                  <th className="py-3 px-4">{isFixedOnlyView ? 'Payout Recipient' : 'Winner / Recipient'}</th>
                  <th className="py-3 px-4 text-right">Interest</th>
                  <th className="py-3 px-4 text-right">
                    {isFixedOnlyView ? 'Discount' : 'Discount / Bid'}
                  </th>
                  <th className="py-3 px-4 text-right">Monthly Pay</th>
                  <th className="py-3 px-4 text-right">Cash in Hand</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-6 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auctions.map((a) => {
                  const rowFixed = a.chitType === 'fixed';
                  return (
                    <tr
                      key={a.id}
                      className={
                        a.isSpecialMonth
                          ? 'bg-amber-50/40 hover:bg-amber-50/70'
                          : 'hover:bg-slate-50/70'
                      }
                    >
                      <td className="py-3 px-6 font-medium text-slate-900 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <Link
                            to={`/admin/chit-groups/${a.chitGroupId}`}
                            className="hover:text-blue-700 hover:underline underline-offset-2"
                          >
                            {a.chitGroupName}
                          </Link>
                          {rowFixed && (
                            <span className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                              Fixed
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-800 tabular-nums whitespace-nowrap">
                        Month {a.monthNumber}/{a.durationMonths}
                        {a.isSpecialMonth && (
                          <span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 text-[10px] font-medium rounded bg-amber-100 text-amber-800 border border-amber-200">
                            Special
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                        {formatDate(a.actualAuctionDate || a.scheduledDate)}
                      </td>
                      <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                        {(() => {
                          const rec = a.recipientSummary;
                          if (rec?.names) {
                            return (
                              <div className="flex items-center justify-between gap-2">
                                <span className="inline-flex flex-wrap items-center gap-1.5">
                                  <span className="text-xs text-slate-500">
                                    {formatMembershipLabel(rec.slotNumber)}
                                  </span>
                                  <span className="text-slate-400">·</span>
                                  <span className="font-medium text-slate-900">{rec.names}</span>
                                  {rec.isJoint && (
                                    <span className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-medium rounded bg-blue-50 text-blue-700 border border-blue-200">
                                      Joint 50/50
                                    </span>
                                  )}
                                  {rec.isReassigned && (
                                    <span className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-medium rounded bg-amber-50 text-amber-800 border border-amber-200">
                                      Reassigned
                                    </span>
                                  )}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void openReassignRecipient(a)}
                                  title="Edit / reassign payout recipient"
                                  aria-label={`Edit Month ${a.monthNumber} payout recipient`}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:text-blue-700 hover:bg-slate-100 rounded cursor-pointer"
                                >
                                  <Pencil className="w-3 h-3" />
                                  Edit
                                </button>
                              </div>
                            );
                          }
                          if (a.status === 'Finalized') {
                            return (
                              <div className="flex items-center justify-between gap-2">
                                <span>
                                  {formatMembershipLabel(a.winningMembershipNumber ?? 0)} ·{' '}
                                  {a.winningCustomersSnapshot ?? ''}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void openReassignRecipient(a)}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:text-blue-700 hover:bg-slate-100 rounded cursor-pointer"
                                >
                                  <Pencil className="w-3 h-3" />
                                  Edit
                                </button>
                              </div>
                            );
                          }
                          return (
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-slate-400">
                                Unassigned ({formatMembershipLabel(a.monthNumber)})
                              </span>
                              <button
                                type="button"
                                onClick={() => void openReassignRecipient(a)}
                                title="Assign / reassign payout recipient"
                                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:text-blue-700 hover:bg-slate-100 rounded cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" />
                                Edit
                              </button>
                            </div>
                          );
                        })()}
                      </td>
                      <td className="py-3 px-4 text-right tabular-money text-slate-600 whitespace-nowrap">
                        {formatINR(a.preview.interestAmount)}
                      </td>
                      <td className="py-3 px-4 text-right tabular-money text-slate-600 whitespace-nowrap">
                        <div>
                          <span>{formatINR(a.preview.discountAmount)}</span>
                          {!rowFixed && a.winningBidAmount !== null && (
                            <span className="block text-[10px] text-blue-700">Bid</span>
                          )}
                        </div>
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
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setEditSched(a);
                                setSchedDate(a.scheduledDate);
                                setSchedDueDate(a.dueDate);
                                setSchedRemarks(a.remarks);
                              }}
                              aria-label="Edit schedule"
                              title="Edit scheduled dates"
                              className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md cursor-pointer"
                            >
                              <Calendar className="w-3.5 h-3.5" />
                            </button>
                            {!rowFixed && (
                              <button
                                type="button"
                                onClick={() => triggerQuickProofUpload(a)}
                                title="Upload WhatsApp Auction Proof (Image, PDF, or Text File)"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-navy-900 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                              >
                                <FileUp className="w-3.5 h-3.5" />
                                Upload Proof
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void openFinalize(a)}
                              className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
                            >
                              {rowFixed ? 'Record Payout' : 'Record Winner'}
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">Finalized</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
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
              {editSched?.chitType === 'fixed' ? 'Scheduled Payout Date' : 'Scheduled Auction Date'}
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
        onClose={() => {
          setFinalizeTarget(null);
          setFinalizeProofFile(null);
        }}
        onFinalized={() => {
          setSuccess(
            finalizeTarget?.chitType === 'fixed'
              ? 'Monthly fixed payout recorded and locked.'
              : 'Auction finalized and snapshot saved.',
          );
          void loadAuctions();
        }}
        auction={finalizeTarget}
        eligibleMemberships={eligibleMembers}
        initialProofFile={finalizeProofFile}
      />

      <ReassignRecipientModal
        open={Boolean(reassignTarget)}
        onClose={() => setReassignTarget(null)}
        onSaved={(msg) => {
          setSuccess(msg);
          void loadAuctions();
        }}
        auction={reassignTarget}
        memberships={reassignMemberships}
      />
    </div>
  );
}
