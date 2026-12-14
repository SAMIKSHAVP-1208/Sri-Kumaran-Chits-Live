import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ChevronRight, FileText, Pencil, Search } from 'lucide-react';
import { DocumentViewerModal } from '../../components/DocumentViewerModal';
import { PaymentRecordModal } from '../../components/PaymentRecordModal';
import { PayoutRecordModal } from '../../components/PayoutRecordModal';
import { EmptyState, NoticeBanner, TableSkeleton } from '../../components/UiStates';
import { apiGet } from '../../services/api';
import type {
  ChitGroupItem,
  MembershipCollectionRow,
  PaymentEntry,
  WinnerPayoutSummaryRow,
} from '../../types';
import { calculateMemberShare } from '../../utils/chitCalculations';
import {
  formatDate,
  formatINR,
  formatMembershipLabel,
  getStatusTextClass,
} from '../../utils/formatters';

interface CollectionsResponse {
  chitGroupName: string;
  monthNumber: number;
  summary: {
    expectedPerSlot: string;
    totalExpected: string;
    totalCollected: string;
    totalRemaining: string;
    paidSlots: number;
    partialSlots: number;
    overdueSlots: number;
    unpaidSlots: number;
    totalSlotsEnrolled: number;
    auctionStatus: string;
    dueDate: string;
    scheduledDate: string;
    auctionId: string;
    isSpecialMonth: boolean;
  };
  rows: MembershipCollectionRow[];
}

export function AdminCollectionsPage() {
  const [section, setSection] = useState<'collections' | 'payouts'>('collections');
  const [groups, setGroups] = useState<ChitGroupItem[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [selectedMonth, setSelectedMonth] = useState(1);
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');

  const [collections, setCollections] = useState<CollectionsResponse | null>(null);
  const [payouts, setPayouts] = useState<WinnerPayoutSummaryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [expandedSlotId, setExpandedSlotId] = useState<string | null>(null);
  const [expandedPayoutId, setExpandedPayoutId] = useState<string | null>(null);
  const [paymentModal, setPaymentModal] = useState<{
    row: MembershipCollectionRow;
    editingEntry?: PaymentEntry | null;
  } | null>(null);
  const [payoutModalRow, setPayoutModalRow] = useState<WinnerPayoutSummaryRow | null>(null);
  const [viewFile, setViewFile] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    apiGet<{ chitGroups: ChitGroupItem[] }>('/api/admin/chit-groups?includeArchived=false')
      .then((res) => {
        setGroups(res.chitGroups);
        if (res.chitGroups[0]) {
          setSelectedGroupId((prev) => prev || res.chitGroups[0].id);
        } else {
          setLoading(false);
        }
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Unable to load chit groups.');
        setLoading(false);
      });
  }, []);

  const selectedGroup = groups.find((g) => g.id === selectedGroupId) ?? null;

  const loadCollections = useCallback(async () => {
    if (!selectedGroupId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiGet<CollectionsResponse>(
        `/api/admin/collections?chitGroupId=${selectedGroupId}&monthNumber=${selectedMonth}`,
      );
      setCollections(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load monthly collections.');
    } finally {
      setLoading(false);
    }
  }, [selectedGroupId, selectedMonth]);

  const loadPayouts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = selectedGroupId ? `?chitGroupId=${selectedGroupId}` : '';
      const res = await apiGet<{ payouts: WinnerPayoutSummaryRow[] }>(`/api/admin/payouts${qs}`);
      setPayouts(res.payouts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load recipient payouts.');
    } finally {
      setLoading(false);
    }
  }, [selectedGroupId]);

  useEffect(() => {
    if (section === 'collections') {
      if (selectedGroupId) void loadCollections();
    } else {
      void loadPayouts();
    }
  }, [section, selectedGroupId, selectedMonth, loadCollections, loadPayouts]);

  const filteredRows = (collections?.rows ?? []).filter((r) => {
    if (statusFilter !== 'all' && r.status !== statusFilter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const names = r.customers.map((c) => `${c.fullName} ${c.phone}`).join(' ').toLowerCase();
      const label = formatMembershipLabel(r.membershipNumber).toLowerCase();
      return names.includes(q) || label.includes(q);
    }
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          <button
            type="button"
            onClick={() => setSection('collections')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              section === 'collections'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Monthly Collections
          </button>
          <button
            type="button"
            onClick={() => setSection('payouts')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              section === 'payouts'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Recipient Payouts
          </button>
        </div>

        <p className="text-xs text-slate-500">
          Manual record-keeping only — record payments received via Cash, UPI, or Bank Transfer.
        </p>
      </div>

      {error && <NoticeBanner tone="error" message={error} onDismiss={() => setError(null)} />}
      {success && <NoticeBanner tone="success" message={success} onDismiss={() => setSuccess(null)} />}

      {groups.length === 0 && !loading ? (
        <div className="bg-white border border-slate-200 rounded-xl">
          <EmptyState
            title="No chit groups available"
            description="Create a chit group and enroll members before recording manual monthly collections or recipient payouts."
            action={
              <Link
                to="/admin/chit-groups"
                className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
              >
                Go to Chit Groups
              </Link>
            }
          />
        </div>
      ) : section === 'collections' ? (
        <>
          {/* Group & Month Selector + Summary */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
            <div className="flex flex-wrap items-center gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Chit Group</label>
                <select
                  value={selectedGroupId}
                  onChange={(e) => {
                    setSelectedGroupId(e.target.value);
                    setSelectedMonth(1);
                    setExpandedSlotId(null);
                  }}
                  className="px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white min-w-[230px]"
                >
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </div>

              {selectedGroup && (
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    Schedule Month
                  </label>
                  <select
                    value={selectedMonth}
                    onChange={(e) => {
                      setSelectedMonth(Number(e.target.value));
                      setExpandedSlotId(null);
                    }}
                    className="px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white min-w-[160px]"
                  >
                    {Array.from({ length: selectedGroup.durationMonths }, (_, i) => i + 1).map(
                      (m) => (
                        <option key={m} value={m}>
                          Month {m} of {selectedGroup.durationMonths}
                        </option>
                      ),
                    )}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  Payment Status
                </label>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="all">All Statuses</option>
                  <option value="Paid">Paid</option>
                  <option value="Partially Paid">Partially Paid</option>
                  <option value="Not Paid">Not Paid</option>
                  <option value="Overdue">Overdue</option>
                </select>
              </div>

              <div className="flex-1 min-w-[200px]">
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  Search Slot / Member
                </label>
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Name, phone, or member #..."
                    className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
            </div>

            {collections && (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pt-4 border-t border-slate-100">
                <div>
                  <p className="text-xs text-slate-500">
                    Expected Per Slot ({collections.summary.auctionStatus})
                  </p>
                  <p className="tabular-money text-lg font-semibold text-slate-900 mt-1">
                    {formatINR(collections.summary.expectedPerSlot)}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Due {formatDate(collections.summary.dueDate)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Total Expected</p>
                  <p className="tabular-money text-lg font-semibold text-slate-900 mt-1">
                    {formatINR(collections.summary.totalExpected)}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {collections.summary.totalSlotsEnrolled} enrolled slot
                    {collections.summary.totalSlotsEnrolled === 1 ? '' : 's'}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Total Collected</p>
                  <p className="tabular-money text-lg font-semibold text-emerald-700 mt-1">
                    {formatINR(collections.summary.totalCollected)}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {collections.summary.paidSlots} paid · {collections.summary.partialSlots} partial
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Remaining Balance</p>
                  <p className="tabular-money text-lg font-semibold text-slate-900 mt-1">
                    {formatINR(collections.summary.totalRemaining)}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {collections.summary.unpaidSlots} not paid · {collections.summary.overdueSlots}{' '}
                    overdue
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Membership Collection Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {loading ? (
              <TableSkeleton rows={6} cols={7} />
            ) : filteredRows.length === 0 ? (
              <EmptyState
                title="No membership slots match this view"
                description="Try clearing your filter or enroll members in this chit group."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                      <th className="py-3 px-4 w-8" />
                      <th className="py-3 px-4">Membership & Customer(s)</th>
                      <th className="py-3 px-4 text-right">Expected</th>
                      <th className="py-3 px-4 text-right">Total Paid</th>
                      <th className="py-3 px-4 text-right">Balance</th>
                      <th className="py-3 px-4">Last Payment</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-6 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredRows.map((row) => {
                      const open = expandedSlotId === row.membershipId;
                      return (
                        <CollectionLedgerRows
                          key={row.membershipId}
                          row={row}
                          open={open}
                          onToggle={() => setExpandedSlotId(open ? null : row.membershipId)}
                          onRecord={() => setPaymentModal({ row, editingEntry: null })}
                          onEdit={(entry) => setPaymentModal({ row, editingEntry: entry })}
                          onViewReceipt={(id, name) => setViewFile({ id, name })}
                        />
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : (
        /* Separate Recipient Payouts View */
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Payout Ledger</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Maintained separately from monthly collections. Supports partial disbursements with
                proof uploads.
              </p>
            </div>
            <select
              value={selectedGroupId}
              onChange={(e) => setSelectedGroupId(e.target.value)}
              className="px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white min-w-[220px]"
            >
              <option value="">All Chit Groups</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </div>

          {loading ? (
            <TableSkeleton rows={5} cols={6} />
          ) : payouts.length === 0 ? (
            <EmptyState
              title="No finalized payouts yet"
              description="Once a monthly payout is finalized, the recipient's calculated Cash in Hand will appear here for payout tracking."
            />
          ) : (
            <div className="divide-y divide-slate-100">
              {payouts.map((row) => {
                const open = expandedPayoutId === row.auctionId;
                return (
                  <div key={row.auctionId}>
                    <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-4 hover:bg-slate-50/70">
                      <button
                        type="button"
                        onClick={() => setExpandedPayoutId(open ? null : row.auctionId)}
                        className="flex items-center gap-3 text-left min-w-[230px] cursor-pointer"
                      >
                        {open ? (
                          <ChevronDown className="w-4 h-4 text-slate-400" />
                        ) : (
                          <ChevronRight className="w-4 h-4 text-slate-400" />
                        )}
                        <div>
                          <p className="text-sm font-medium text-slate-900">
                            {row.chitGroupName} · Month {row.monthNumber}
                          </p>
                          <p className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-1.5">
                            <span>{formatMembershipLabel(row.membershipNumber)}</span>
                            {(row.isJoint || row.winnerCustomers.length === 2) && (
                              <span className="inline-flex items-center px-1.5 py-0.5 text-[11px] font-medium rounded bg-blue-50 text-blue-700 border border-blue-200">
                                Joint · 50/50
                              </span>
                            )}
                            <span>
                              — {row.winnerNames} · {formatDate(row.auctionDate)}
                            </span>
                          </p>
                        </div>
                      </button>

                      <div className="flex flex-wrap items-center gap-6 text-sm">
                        <div className="text-right">
                          <span className="text-xs text-slate-500 block">Cash in Hand</span>
                          <span className="tabular-money font-medium text-slate-900">
                            {formatINR(row.cashInHand)}
                          </span>
                          {(row.isJoint || row.winnerCustomers.length === 2) && (
                            <span className="block text-[11px] text-blue-700 tabular-money">
                              {formatINR(
                                row.perMemberCashInHand ??
                                  calculateMemberShare(row.cashInHand, true),
                              )}{' '}
                              each
                            </span>
                          )}
                        </div>
                        <div className="text-right">
                          <span className="text-xs text-slate-500 block">Disbursed</span>
                          <span className="tabular-money font-medium text-emerald-700">
                            {formatINR(row.totalPaid)}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="text-xs text-slate-500 block">Remaining</span>
                          <span className="tabular-money font-semibold text-slate-900">
                            {formatINR(row.remainingBalance)}
                          </span>
                        </div>
                        <span className={`text-xs min-w-[84px] ${getStatusTextClass(row.status)}`}>
                          {row.status}
                        </span>
                        <button
                          type="button"
                          onClick={() => setPayoutModalRow(row)}
                          className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer whitespace-nowrap"
                        >
                          Record Payout
                        </button>
                      </div>
                    </div>

                    {open && (
                      <div className="bg-slate-50 px-8 py-4 border-t border-slate-100">
                        {row.payouts.length === 0 ? (
                          <p className="text-xs text-slate-500">
                            No payout entries recorded for this recipient yet.
                          </p>
                        ) : (
                          <table className="w-full text-xs">
                            <thead>
                              <tr className="text-left text-slate-500 border-b border-slate-200">
                                <th className="py-2 pr-4">Date</th>
                                <th className="py-2 pr-4">Paid To</th>
                                <th className="py-2 pr-4">Method & Ref</th>
                                <th className="py-2 pr-4">Remarks</th>
                                <th className="py-2 pr-4 text-right">Amount</th>
                                <th className="py-2 text-right">Proof</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200/70">
                              {row.payouts.map((po) => (
                                <tr key={po.id}>
                                  <td className="py-2 pr-4">{formatDate(po.payoutDate)}</td>
                                  <td className="py-2 pr-4 font-medium text-slate-900">
                                    {po.paidToCustomerName || row.winnerNames}
                                  </td>
                                  <td className="py-2 pr-4 text-slate-600">
                                    {po.paymentMethod}
                                    {po.referenceNumber ? ` · ${po.referenceNumber}` : ''}
                                  </td>
                                  <td className="py-2 pr-4 text-slate-600">{po.remarks || '—'}</td>
                                  <td className="py-2 pr-4 text-right tabular-money font-medium text-slate-900">
                                    {formatINR(po.amount)}
                                  </td>
                                  <td className="py-2 text-right">
                                    {po.proofFileId ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setViewFile({
                                            id: po.proofFileId!,
                                            name: po.proofFileName || 'Payout Proof',
                                          })
                                        }
                                        className="inline-flex items-center gap-1 text-blue-700 hover:underline cursor-pointer"
                                      >
                                        <FileText className="w-3.5 h-3.5" />
                                        View
                                      </button>
                                    ) : (
                                      <span className="text-slate-400">—</span>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {collections && selectedGroup && (
        <PaymentRecordModal
          open={Boolean(paymentModal)}
          onClose={() => setPaymentModal(null)}
          onSaved={() => {
            setSuccess(
              paymentModal?.editingEntry
                ? 'Payment record updated and logged.'
                : 'Manual payment recorded successfully.',
            );
            void loadCollections();
          }}
          chitGroupId={selectedGroup.id}
          chitGroupName={selectedGroup.name}
          auctionId={collections.summary.auctionId}
          monthNumber={selectedMonth}
          row={paymentModal?.row ?? null}
          editingEntry={paymentModal?.editingEntry ?? null}
        />
      )}

      <PayoutRecordModal
        open={Boolean(payoutModalRow)}
        onClose={() => setPayoutModalRow(null)}
        onSaved={() => {
          setSuccess('Recipient payout recorded.');
          void loadPayouts();
        }}
        payoutRow={payoutModalRow}
      />

      <DocumentViewerModal file={viewFile} onClose={() => setViewFile(null)} />
    </div>
  );
}

function CollectionLedgerRows({
  row,
  open,
  onToggle,
  onRecord,
  onEdit,
  onViewReceipt,
}: {
  row: MembershipCollectionRow;
  open: boolean;
  onToggle: () => void;
  onRecord: () => void;
  onEdit: (entry: PaymentEntry) => void;
  onViewReceipt: (id: string, name: string) => void;
}) {
  return (
    <>
      <tr className="hover:bg-slate-50/70">
        <td className="py-3.5 px-4">
          <button
            type="button"
            onClick={onToggle}
            aria-label="Expand payment history"
            className="text-slate-400 hover:text-slate-800 cursor-pointer"
          >
            {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          </button>
        </td>
        <td className="py-3.5 px-4">
          <p className="font-medium text-slate-900 flex flex-wrap items-center gap-1.5">
            <span>{formatMembershipLabel(row.membershipNumber)}</span>
            {row.isJoint && (
              <span className="inline-flex items-center px-1.5 py-0.5 text-[11px] font-medium rounded bg-blue-50 text-blue-700 border border-blue-200">
                Joint · 50/50
              </span>
            )}
            <span>· {row.customers.map((c) => c.fullName).join(' & ')}</span>
          </p>
          <p className="text-xs text-slate-500 mt-0.5">
            {row.isJoint ? 'Joint Slot (2 members)' : 'Individual'} · {row.payments.length} entr
            {row.payments.length === 1 ? 'y' : 'ies'}
          </p>
        </td>
        <td className="py-3.5 px-4 text-right tabular-money text-slate-700 whitespace-nowrap">
          {formatINR(row.expectedAmount)}
          {row.isJoint && (
            <span className="block text-[11px] text-blue-700">
              {formatINR(
                row.perMemberExpectedAmount ?? calculateMemberShare(row.expectedAmount, true),
              )}{' '}
              each
            </span>
          )}
        </td>
        <td className="py-3.5 px-4 text-right tabular-money font-medium text-emerald-700 whitespace-nowrap">
          {formatINR(row.totalPaid)}
          {Number(row.excessAmount) > 0 && (
            <span className="block text-[11px] text-amber-700">
              +{formatINR(row.excessAmount)} excess
            </span>
          )}
        </td>
        <td className="py-3.5 px-4 text-right tabular-money font-semibold text-slate-900 whitespace-nowrap">
          {formatINR(row.remainingBalance)}
        </td>
        <td className="py-3.5 px-4 text-slate-600 whitespace-nowrap">
          {formatDate(row.lastPaymentDate)}
        </td>
        <td className={`py-3.5 px-4 text-xs whitespace-nowrap ${getStatusTextClass(row.status)}`}>
          {row.status}
        </td>
        <td className="py-3.5 px-6 text-right whitespace-nowrap">
          <button
            type="button"
            onClick={onRecord}
            disabled={row.customers.length === 0}
            className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50 cursor-pointer"
          >
            Record Payment
          </button>
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={8} className="bg-slate-50 px-8 py-4 border-t border-slate-100">
            {row.payments.length === 0 ? (
              <p className="text-xs text-slate-500">
                No payment entries recorded yet for this membership month.
              </p>
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b border-slate-200">
                    <th className="py-2 pr-4">Date</th>
                    <th className="py-2 pr-4">Paid By</th>
                    <th className="py-2 pr-4">Method & Ref</th>
                    <th className="py-2 pr-4">Remarks</th>
                    <th className="py-2 pr-4 text-right">Amount</th>
                    <th className="py-2 text-right">Receipt / Edit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70">
                  {row.payments.map((entry) => (
                    <tr key={entry.id}>
                      <td className="py-2 pr-4 whitespace-nowrap">
                        {formatDate(entry.paymentDate)}
                      </td>
                      <td className="py-2 pr-4 font-medium text-slate-900 whitespace-nowrap">
                        {entry.paidByCustomerName}
                      </td>
                      <td className="py-2 pr-4 text-slate-600 whitespace-nowrap">
                        {entry.paymentMethod}
                        {entry.referenceNumber ? ` · ${entry.referenceNumber}` : ''}
                      </td>
                      <td className="py-2 pr-4 text-slate-600">
                        {entry.remarks || '—'}
                        {entry.excessHandling ? ` (Excess: ${entry.excessHandling})` : ''}
                      </td>
                      <td className="py-2 pr-4 text-right tabular-money font-medium text-slate-900 whitespace-nowrap">
                        {formatINR(entry.amount)}
                      </td>
                      <td className="py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-3">
                          {entry.receiptFileId && (
                            <button
                              type="button"
                              onClick={() =>
                                onViewReceipt(
                                  entry.receiptFileId!,
                                  entry.receiptFileName || 'Payment Receipt',
                                )
                              }
                              className="inline-flex items-center gap-1 text-blue-700 hover:underline cursor-pointer"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              Receipt
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onEdit(entry)}
                            className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                            Edit
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </td>
        </tr>
      )}
    </>
  );
}
