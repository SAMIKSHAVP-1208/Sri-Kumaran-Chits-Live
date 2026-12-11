import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Calendar,
  ChevronDown,
  ChevronRight,
  FileText,
  Pencil,
  Plus,
  UserMinus,
  UserPlus,
} from 'lucide-react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { DocumentViewerModal } from '../../components/DocumentViewerModal';
import { FinalizeAuctionModal } from '../../components/FinalizeAuctionModal';
import { Modal } from '../../components/Modal';
import { PaymentRecordModal } from '../../components/PaymentRecordModal';
import { PayoutRecordModal } from '../../components/PayoutRecordModal';
import { EmptyState, NoticeBanner, TableSkeleton } from '../../components/UiStates';
import { apiDelete, apiGet, apiPost, apiPut } from '../../services/api';
import type {
  AuctionItem,
  ChitGroupItem,
  ChitStatus,
  CustomerSummary,
  MembershipCollectionRow,
  MembershipItem,
  MembershipStatus,
  PaymentEntry,
  WinnerPayoutSummaryRow,
} from '../../types';
import {
  formatDate,
  formatINR,
  formatMembershipLabel,
  getStatusTextClass,
  todayISO,
} from '../../utils/formatters';

// Strictly five tabs per business specification
type DetailTab = 'overview' | 'members' | 'auctions' | 'collections' | 'payouts';

const TABS: Array<{ id: DetailTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'members', label: 'Members' },
  { id: 'auctions', label: 'Monthly Auctions' },
  { id: 'collections', label: 'Collections' },
  { id: 'payouts', label: 'Winner Payouts' },
];

interface GroupDetailResponse {
  chitGroup: ChitGroupItem;
  memberships: MembershipItem[];
  auctions: AuctionItem[];
  winnerPayouts: WinnerPayoutSummaryRow[];
}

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

export function ChitGroupDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [activeTab, setActiveTab] = useState<DetailTab>('overview');
  const [detail, setDetail] = useState<GroupDetailResponse | null>(null);
  const [allCustomers, setAllCustomers] = useState<CustomerSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Enroll new membership slot modal
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [isJointEnroll, setIsJointEnroll] = useState(false);
  const [primaryCustomerId, setPrimaryCustomerId] = useState('');
  const [secondaryCustomerId, setSecondaryCustomerId] = useState('');
  const [joiningDate, setJoiningDate] = useState(todayISO());
  const [enrollStatus, setEnrollStatus] = useState<MembershipStatus>('Active');
  const [enrollNotes, setEnrollNotes] = useState('');
  const [enrollSaving, setEnrollSaving] = useState(false);
  const [enrollError, setEnrollError] = useState<string | null>(null);

  // Quick-create new customer inline during enrollment
  const [quickAddTarget, setQuickAddTarget] = useState<'primary' | 'secondary' | 'joint' | null>(null);
  const [quickName, setQuickName] = useState('');
  const [quickPhone, setQuickPhone] = useState('');
  const [quickEmail, setQuickEmail] = useState('');
  const [quickSaving, setQuickSaving] = useState(false);

  // Add 2nd joint customer to existing slot modal
  const [addJointSlot, setAddJointSlot] = useState<MembershipItem | null>(null);
  const [addJointCustomerId, setAddJointCustomerId] = useState('');
  const [addJointSaving, setAddJointSaving] = useState(false);
  const [addJointError, setAddJointError] = useState<string | null>(null);

  // Remove 1 customer from joint slot confirmation
  const [removeJoint, setRemoveJoint] = useState<{
    membershipId: string;
    membershipNumber: number;
    customerId: string;
    customerName: string;
  } | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);

  // Close group confirmation
  const [statusDialog, setStatusDialog] = useState<ChitStatus | null>(null);
  const [statusBusy, setStatusBusy] = useState(false);

  // Edit auction schedule modal
  const [scheduleAuction, setScheduleAuction] = useState<AuctionItem | null>(null);
  const [schedDate, setSchedDate] = useState('');
  const [schedDueDate, setSchedDueDate] = useState('');
  const [schedRemarks, setSchedRemarks] = useState('');
  const [schedSaving, setSchedSaving] = useState(false);

  // Finalize auction modal
  const [finalizeAuction, setFinalizeAuction] = useState<AuctionItem | null>(null);

  // Collections tab state
  const [selectedMonth, setSelectedMonth] = useState<number>(1);
  const [collections, setCollections] = useState<CollectionsResponse | null>(null);
  const [collectionsLoading, setCollectionsLoading] = useState(false);
  const [expandedSlotId, setExpandedSlotId] = useState<string | null>(null);
  const [paymentModal, setPaymentModal] = useState<{
    row: MembershipCollectionRow;
    editingEntry?: PaymentEntry | null;
  } | null>(null);

  // Winner payouts tab state
  const [expandedPayoutId, setExpandedPayoutId] = useState<string | null>(null);
  const [payoutModalRow, setPayoutModalRow] = useState<WinnerPayoutSummaryRow | null>(null);

  // Document viewer
  const [viewFile, setViewFile] = useState<{ id: string; name: string } | null>(null);

  const loadDetail = useCallback(async () => {
    if (!id) return;
    setError(null);
    try {
      const [res, custRes] = await Promise.all([
        apiGet<GroupDetailResponse>(`/api/admin/chit-groups/${id}`),
        apiGet<{ customers: CustomerSummary[] }>('/api/admin/customers?status=active'),
      ]);
      setDetail(res);
      setAllCustomers(custRes.customers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load chit group details.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  const loadCollections = useCallback(async () => {
    if (!id) return;
    setCollectionsLoading(true);
    try {
      const res = await apiGet<CollectionsResponse>(
        `/api/admin/collections?chitGroupId=${id}&monthNumber=${selectedMonth}`,
      );
      setCollections(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load collections.');
    } finally {
      setCollectionsLoading(false);
    }
  }, [id, selectedMonth]);

  useEffect(() => {
    setLoading(true);
    void loadDetail();
  }, [loadDetail]);

  useEffect(() => {
    if (activeTab === 'collections' && id) {
      void loadCollections();
    }
  }, [activeTab, id, selectedMonth, loadCollections]);

  const handleQuickCreateCustomer = async (e: FormEvent) => {
    e.preventDefault();
    if (!quickName.trim() || !quickPhone.trim()) return;
    setQuickSaving(true);
    setEnrollError(null);
    setAddJointError(null);
    try {
      const created = await apiPost<{ customer: CustomerSummary }>('/api/admin/customers', {
        fullName: quickName.trim(),
        phone: quickPhone.trim(),
        email: quickEmail.trim(),
      });
      const newCust = created.customer;
      setAllCustomers((prev) => [...prev, newCust].sort((a, b) => a.fullName.localeCompare(b.fullName)));
      if (quickAddTarget === 'primary') setPrimaryCustomerId(newCust.id);
      if (quickAddTarget === 'secondary') setSecondaryCustomerId(newCust.id);
      if (quickAddTarget === 'joint') setAddJointCustomerId(newCust.id);
      setQuickAddTarget(null);
      setQuickName('');
      setQuickPhone('');
      setQuickEmail('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to create customer.';
      if (quickAddTarget === 'joint') setAddJointError(msg);
      else setEnrollError(msg);
    } finally {
      setQuickSaving(false);
    }
  };

  const handleEnrollSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!id) return;
    setEnrollError(null);

    if (!primaryCustomerId) {
      setEnrollError('Select the primary customer for this membership slot.');
      return;
    }
    if (isJointEnroll) {
      if (!secondaryCustomerId) {
        setEnrollError('Select the second joint customer or switch to Individual membership.');
        return;
      }
      if (secondaryCustomerId === primaryCustomerId) {
        setEnrollError('The same customer cannot be added twice to the same membership slot.');
        return;
      }
    }

    setEnrollSaving(true);
    try {
      await apiPost(`/api/admin/chit-groups/${id}/memberships`, {
        customerIds: isJointEnroll ? [primaryCustomerId, secondaryCustomerId] : [primaryCustomerId],
        joiningDate,
        status: enrollStatus,
        notes: enrollNotes.trim(),
      });
      setEnrollOpen(false);
      setSuccess(
        isJointEnroll
          ? 'Enrolled new joint membership slot (counts as 1 slot).'
          : 'Enrolled new individual membership slot.',
      );
      await loadDetail();
    } catch (err) {
      setEnrollError(err instanceof Error ? err.message : 'Unable to enroll membership slot.');
    } finally {
      setEnrollSaving(false);
    }
  };

  const handleAddJointSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!addJointSlot || !addJointCustomerId) return;
    setAddJointSaving(true);
    setAddJointError(null);
    try {
      await apiPost(`/api/admin/memberships/${addJointSlot.id}/customers`, {
        customerId: addJointCustomerId,
      });
      setAddJointSlot(null);
      setSuccess(
        `Added joint co-member to ${formatMembershipLabel(addJointSlot.membershipNumber)}.`,
      );
      await loadDetail();
    } catch (err) {
      setAddJointError(err instanceof Error ? err.message : 'Unable to add joint customer.');
    } finally {
      setAddJointSaving(false);
    }
  };

  const handleConfirmRemoveJoint = async () => {
    if (!removeJoint) return;
    setRemoveBusy(true);
    setError(null);
    try {
      await apiDelete(
        `/api/admin/memberships/${removeJoint.membershipId}/customers/${removeJoint.customerId}`,
      );
      setSuccess(
        `Removed ${removeJoint.customerName} from ${formatMembershipLabel(removeJoint.membershipNumber)}. The remaining co-member keeps the slot.`,
      );
      setRemoveJoint(null);
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove co-member.');
      setRemoveJoint(null);
    } finally {
      setRemoveBusy(false);
    }
  };

  const handleMembershipStatusChange = async (membershipId: string, status: MembershipStatus) => {
    setError(null);
    try {
      await apiPut(`/api/admin/memberships/${membershipId}`, { status });
      setSuccess(`Updated membership status to ${status}.`);
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update membership status.');
    }
  };

  const handleUpdateGroupStatus = async () => {
    if (!id || !statusDialog || !detail) return;
    setStatusBusy(true);
    try {
      await apiPut(`/api/admin/chit-groups/${id}`, { status: statusDialog });
      setSuccess(`Updated "${detail.chitGroup.name}" status to ${statusDialog}.`);
      setStatusDialog(null);
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update chit status.');
      setStatusDialog(null);
    } finally {
      setStatusBusy(false);
    }
  };

  const handleSaveSchedule = async (e: FormEvent) => {
    e.preventDefault();
    if (!scheduleAuction) return;
    setSchedSaving(true);
    try {
      await apiPut(`/api/admin/auctions/${scheduleAuction.id}/schedule`, {
        scheduledDate: schedDate,
        dueDate: schedDueDate,
        remarks: schedRemarks.trim(),
      });
      setScheduleAuction(null);
      setSuccess(`Updated schedule for Month ${scheduleAuction.monthNumber}.`);
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update schedule.');
    } finally {
      setSchedSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl">
        <TableSkeleton rows={6} cols={5} />
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="space-y-4">
        <Link
          to="/admin/chit-groups"
          className="inline-flex items-center gap-1.5 text-sm text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Chit Groups
        </Link>
        <NoticeBanner tone="error" message={error ?? 'Chit group not found.'} />
      </div>
    );
  }

  const { chitGroup: g, memberships: slotList, auctions: auctionList, winnerPayouts } = detail;
  const eligibleWinners = slotList.filter((m) => m.status !== 'Withdrawn' && !m.hasWon);
  const collectionPct =
    Number(g.totalExpected) > 0
      ? Math.min(100, Math.round((Number(g.totalCollected) / Number(g.totalExpected)) * 100))
      : 0;
  const auctionPct =
    g.durationMonths > 0 ? Math.round((g.finalizedAuctions / g.durationMonths) * 100) : 0;

  return (
    <div className="space-y-6">
      {/* Header breadcrumb & title — never displays internal Chit ID */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            to="/admin/chit-groups"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 mb-2"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Chit Groups
          </Link>
          <h2 className="text-2xl font-semibold text-slate-900 tracking-tight">{g.name}</h2>
          <p className="text-sm text-slate-500 mt-1">
            <span className="tabular-money text-slate-700 font-medium">
              {formatINR(g.chitAmount)}
            </span>{' '}
            · {g.durationMonths} months · {g.filledSlots}/{g.totalSlots} slots filled ·{' '}
            <span className={getStatusTextClass(g.status)}>{g.status}</span>
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {g.status !== 'Closed' && (
            <button
              type="button"
              onClick={() => setStatusDialog('Closed')}
              className="px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              Close Chit
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setIsJointEnroll(false);
              setPrimaryCustomerId('');
              setSecondaryCustomerId('');
              setJoiningDate(todayISO());
              setEnrollStatus('Active');
              setEnrollNotes('');
              setEnrollError(null);
              setQuickAddTarget(null);
              setEnrollOpen(true);
            }}
            disabled={g.filledSlots >= g.totalSlots || g.status === 'Closed'}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Enroll Slot
          </button>
        </div>
      </div>

      {error && <NoticeBanner tone="error" message={error} onDismiss={() => setError(null)} />}
      {success && <NoticeBanner tone="success" message={success} onDismiss={() => setSuccess(null)} />}

      {/* Strictly 5 Tabs */}
      <div className="border-b border-slate-200 overflow-x-auto">
        <nav className="flex items-center gap-6 min-w-max" aria-label="Chit group sections">
          {TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`py-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'border-blue-700 text-blue-700'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>
      </div>

      {/* TAB 1: OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="grid lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
            <h3 className="text-sm font-semibold text-slate-900 mb-4">Chit Group Particulars</h3>
            <dl className="divide-y divide-slate-100 text-sm">
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-slate-500">Chit Name</dt>
                <dd className="font-medium text-slate-900 text-right">{g.name}</dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-slate-500">Chit Amount</dt>
                <dd className="tabular-money font-semibold text-slate-900">
                  {formatINR(g.chitAmount)}
                </dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-slate-500">Duration</dt>
                <dd className="tabular-nums text-slate-900">{g.durationMonths} Months</dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-slate-500">Membership Slots</dt>
                <dd className="tabular-nums text-slate-900">
                  {g.filledSlots} filled of {g.totalSlots} total slots
                  {g.individualCustomerCount !== g.filledSlots && (
                    <span className="text-xs text-slate-500 ml-1.5">
                      ({g.individualCustomerCount} individual profiles)
                    </span>
                  )}
                </dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-slate-500">Start Date</dt>
                <dd className="text-slate-900">{formatDate(g.startDate)}</dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-slate-500">Auction Day / Monthly Due Day</dt>
                <dd className="tabular-nums text-slate-900">
                  Day {g.auctionDay} / Day {g.monthlyDueDay}
                </dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-slate-500">Current Status</dt>
                <dd className={getStatusTextClass(g.status)}>{g.status}</dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-slate-500">Interest Rate</dt>
                <dd className="tabular-nums text-slate-900">1.4% (Globally fixed)</dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-slate-500">Owner Commission</dt>
                <dd className="tabular-money text-slate-900">
                  {formatINR(g.ownerCommission)} per normal month
                </dd>
              </div>
              {g.notes && (
                <div className="py-3">
                  <dt className="text-slate-500 mb-1">Notes</dt>
                  <dd className="text-slate-700 leading-relaxed">{g.notes}</dd>
                </div>
              )}
            </dl>
          </div>

          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-6">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Progress Summary</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                All calculations strictly use {g.totalSlots} membership slots.
              </p>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-sm">
                <span className="text-slate-600">Auction Progress</span>
                <span className="tabular-nums font-medium text-slate-900">
                  {g.finalizedAuctions} / {g.durationMonths} months ({auctionPct}%)
                </span>
              </div>
              <svg className="w-full h-2.5 rounded-full overflow-hidden" role="progressbar" aria-valuenow={auctionPct} aria-valuemin={0} aria-valuemax={100}>
                <rect width="100%" height="100%" fill="#E2E8F0" />
                <rect width={`${auctionPct}%`} height="100%" fill="#0B1B34" />
              </svg>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-sm">
                <span className="text-slate-600">Collection Progress</span>
                <span className="tabular-nums font-medium text-slate-900">{collectionPct}%</span>
              </div>
              <svg className="w-full h-2.5 rounded-full overflow-hidden" role="progressbar" aria-valuenow={collectionPct} aria-valuemin={0} aria-valuemax={100}>
                <rect width="100%" height="100%" fill="#E2E8F0" />
                <rect width={`${collectionPct}%`} height="100%" fill="#1D4ED8" />
              </svg>
              <div className="flex items-center justify-between text-xs text-slate-500 pt-1">
                <span>Collected: {formatINR(g.totalCollected)}</span>
                <span>Expected (finalized): {formatINR(g.totalExpected)}</span>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-100 text-xs text-slate-600 space-y-1.5 leading-relaxed">
              <p className="font-medium text-slate-800">Calculation Rule Reminder</p>
              <p>
                Normal months use Interest = 1.4% of Chit Amount, Discount = Interest × (Slots −
                Month + 1), and configured Owner Commission of {formatINR(g.ownerCommission)}.
              </p>
              <p>
                Month 2 and Month {g.durationMonths}
                {g.durationMonths === 2 ? ' (same final month, applied once)' : ''} carry ₹0
                discount and ₹0 owner commission.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: MEMBERS */}
      {activeTab === 'members' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Enrolled Membership Slots ({g.filledSlots} / {g.totalSlots})
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Each slot holds 1 individual customer or up to 2 joint customers sharing one
                membership number and counted as 1 slot.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setIsJointEnroll(false);
                setPrimaryCustomerId('');
                setSecondaryCustomerId('');
                setEnrollError(null);
                setQuickAddTarget(null);
                setEnrollOpen(true);
              }}
              disabled={g.filledSlots >= g.totalSlots}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Membership Slot
            </button>
          </div>

          {slotList.length === 0 ? (
            <EmptyState
              title="No members enrolled yet"
              description="Enroll an existing customer or create a new profile. You can assign one individual or two joint customers to each slot."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                    <th className="py-3 px-6">Membership No.</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4">Customer(s)</th>
                    <th className="py-3 px-4">Joined</th>
                    <th className="py-3 px-4">Auction Status</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-6 text-right">Joint Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {slotList.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50/70 align-top">
                      <td className="py-3.5 px-6 font-medium text-slate-900 tabular-nums whitespace-nowrap">
                        {formatMembershipLabel(m.membershipNumber)}
                      </td>
                      <td className="py-3.5 px-4 text-xs whitespace-nowrap text-slate-600">
                        {m.isJoint ? 'Joint (2/2)' : 'Individual (1/2)'}
                      </td>
                      <td className="py-3.5 px-4 space-y-1.5">
                        {m.customers.map((c) => (
                          <div key={c.customerId} className="flex items-center justify-between gap-3">
                            <div>
                              <span className="font-medium text-slate-900">{c.fullName}</span>
                              <span className="text-xs text-slate-500 ml-2 tabular-nums">
                                {c.phone}
                              </span>
                              {!c.isActive && (
                                <span className="text-xs text-red-600 ml-1.5">· Inactive</span>
                              )}
                            </div>
                            {m.customers.length === 2 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setRemoveJoint({
                                    membershipId: m.id,
                                    membershipNumber: m.membershipNumber,
                                    customerId: c.customerId,
                                    customerName: c.fullName,
                                  })
                                }
                                title="Remove from joint slot"
                                className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-red-700 cursor-pointer whitespace-nowrap"
                              >
                                <UserMinus className="w-3.5 h-3.5" />
                                Remove
                              </button>
                            )}
                          </div>
                        ))}
                      </td>
                      <td className="py-3.5 px-4 text-slate-600 whitespace-nowrap">
                        {formatDate(m.joiningDate)}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600 whitespace-nowrap">
                        {m.hasWon ? `Won Month ${m.wonMonthNumber}` : 'Not yet won'}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <select
                          value={m.status}
                          onChange={(e) =>
                            void handleMembershipStatusChange(
                              m.id,
                              e.target.value as MembershipStatus,
                            )
                          }
                          className="px-2.5 py-1 text-xs border border-slate-200 rounded-md bg-white text-slate-800"
                        >
                          <option value="Active">Active</option>
                          <option value="Pending">Pending</option>
                          <option value="Completed">Completed</option>
                          <option value="Withdrawn">Withdrawn</option>
                        </select>
                      </td>
                      <td className="py-3.5 px-6 text-right whitespace-nowrap">
                        {m.customers.length < 2 ? (
                          <button
                            type="button"
                            onClick={() => {
                              setAddJointSlot(m);
                              setAddJointCustomerId('');
                              setAddJointError(null);
                              setQuickAddTarget(null);
                            }}
                            className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800 cursor-pointer"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                            Add Joint Member
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">Max 2 reached</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: MONTHLY AUCTIONS */}
      {activeTab === 'auctions' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">
              Monthly Auction Schedule & Results
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Calculations use the auction month number (M) and {g.totalSlots} total slots (N).
              Finalized rows show locked snapshots.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Month</th>
                  <th className="py-3 px-4">Auction Date</th>
                  <th className="py-3 px-4">Winner</th>
                  <th className="py-3 px-4 text-right">Discount</th>
                  <th className="py-3 px-4 text-right">After Discount</th>
                  <th className="py-3 px-4 text-right">Monthly Pay</th>
                  <th className="py-3 px-4 text-right">Commission</th>
                  <th className="py-3 px-4 text-right">Cash in Hand</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-6 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auctionList.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-6 font-medium text-slate-900 whitespace-nowrap tabular-nums">
                      Month {a.monthNumber}
                      {a.isSpecialMonth && (
                        <span className="text-xs text-gold-600 ml-1.5 font-normal">· Special</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                      {formatDate(a.actualAuctionDate || a.scheduledDate)}
                    </td>
                    <td className="py-3 px-4 text-slate-800 whitespace-nowrap">
                      {a.status === 'Finalized' ? (
                        <span>
                          {formatMembershipLabel(a.winningMembershipNumber ?? 0)} ·{' '}
                          {a.winningCustomersSnapshot}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right tabular-money text-slate-700 whitespace-nowrap">
                      {formatINR(a.preview.discountAmount)}
                    </td>
                    <td className="py-3 px-4 text-right tabular-money text-slate-700 whitespace-nowrap">
                      {formatINR(a.preview.afterDiscountAmount)}
                    </td>
                    <td className="py-3 px-4 text-right tabular-money font-medium text-slate-900 whitespace-nowrap">
                      {formatINR(a.preview.monthlyPayPerSlot)}
                    </td>
                    <td className="py-3 px-4 text-right tabular-money text-slate-700 whitespace-nowrap">
                      {formatINR(a.preview.ownerCommission)}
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
                              setScheduleAuction(a);
                              setSchedDate(a.scheduledDate);
                              setSchedDueDate(a.dueDate);
                              setSchedRemarks(a.remarks);
                            }}
                            title="Edit scheduled date"
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md cursor-pointer"
                          >
                            <Calendar className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setFinalizeAuction(a)}
                            className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
                          >
                            Finalize
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">Locked</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: COLLECTIONS */}
      {activeTab === 'collections' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <label className="text-sm font-medium text-slate-700 whitespace-nowrap">
                Auction Month
              </label>
              <select
                value={selectedMonth}
                onChange={(e) => {
                  setSelectedMonth(Number(e.target.value));
                  setExpandedSlotId(null);
                }}
                className="px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {auctionList.map((a) => (
                  <option key={a.id} value={a.monthNumber}>
                    Month {a.monthNumber} ({a.status}) — Due {formatDate(a.dueDate)}
                  </option>
                ))}
              </select>
            </div>
            {collections && (
              <div className="flex flex-wrap items-center gap-6 text-sm">
                <div>
                  <span className="text-xs text-slate-500 block">Expected / Slot</span>
                  <span className="tabular-money font-semibold text-slate-900">
                    {formatINR(collections.summary.expectedPerSlot)}
                  </span>
                </div>
                <div>
                  <span className="text-xs text-slate-500 block">Total Collected</span>
                  <span className="tabular-money font-semibold text-emerald-700">
                    {formatINR(collections.summary.totalCollected)}
                  </span>
                </div>
                <div>
                  <span className="text-xs text-slate-500 block">Total Pending</span>
                  <span className="tabular-money font-semibold text-slate-900">
                    {formatINR(collections.summary.totalRemaining)}
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {collectionsLoading ? (
              <TableSkeleton rows={5} cols={6} />
            ) : !collections || collections.rows.length === 0 ? (
              <EmptyState
                title="No membership slots enrolled"
                description="Enroll members in this chit group to record manual monthly collections."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                      <th className="py-3 px-4 w-8" />
                      <th className="py-3 px-4">Slot & Member(s)</th>
                      <th className="py-3 px-4 text-right">Expected</th>
                      <th className="py-3 px-4 text-right">Total Paid</th>
                      <th className="py-3 px-4 text-right">Balance</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-6 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {collections.rows.map((row) => {
                      const isExpanded = expandedSlotId === row.membershipId;
                      return (
                        <CollectionRowGroup
                          key={row.membershipId}
                          row={row}
                          isExpanded={isExpanded}
                          onToggle={() =>
                            setExpandedSlotId(isExpanded ? null : row.membershipId)
                          }
                          onRecord={() => setPaymentModal({ row, editingEntry: null })}
                          onEdit={(entry) => setPaymentModal({ row, editingEntry: entry })}
                          onViewReceipt={(fileId, name) => setViewFile({ id: fileId, name })}
                        />
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: WINNER PAYOUTS */}
      {activeTab === 'payouts' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">Winner Payouts</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Tracked separately from monthly collections. Record full or partial winner
              disbursements with optional proof attachments.
            </p>
          </div>
          {winnerPayouts.length === 0 ? (
            <EmptyState
              title="No finalized auction winners yet"
              description="Finalize a monthly auction in the Monthly Auctions tab to track the winner's Cash in Hand payout."
            />
          ) : (
            <div className="divide-y divide-slate-100">
              {winnerPayouts.map((row) => {
                const isOpen = expandedPayoutId === row.auctionId;
                return (
                  <div key={row.auctionId}>
                    <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-4 hover:bg-slate-50/70">
                      <button
                        type="button"
                        onClick={() => setExpandedPayoutId(isOpen ? null : row.auctionId)}
                        className="flex items-center gap-3 text-left min-w-[200px] cursor-pointer"
                      >
                        {isOpen ? (
                          <ChevronDown className="w-4 h-4 text-slate-400" />
                        ) : (
                          <ChevronRight className="w-4 h-4 text-slate-400" />
                        )}
                        <div>
                          <p className="text-sm font-medium text-slate-900">
                            Month {row.monthNumber} · {formatMembershipLabel(row.membershipNumber)}{' '}
                            — {row.winnerNames}
                          </p>
                          <p className="text-xs text-slate-500 mt-0.5">
                            Auction Date: {formatDate(row.auctionDate)} · {row.payouts.length}{' '}
                            disbursement{row.payouts.length === 1 ? '' : 's'}
                          </p>
                        </div>
                      </button>

                      <div className="flex flex-wrap items-center gap-6 text-sm">
                        <div className="text-right">
                          <span className="text-xs text-slate-500 block">Cash in Hand</span>
                          <span className="tabular-money font-medium text-slate-900">
                            {formatINR(row.cashInHand)}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="text-xs text-slate-500 block">Paid</span>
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

                    {isOpen && (
                      <div className="bg-slate-50 px-6 py-4 border-t border-slate-100">
                        {row.payouts.length === 0 ? (
                          <p className="text-xs text-slate-500">No disbursements recorded yet.</p>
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
                                  <td className="py-2 pr-4 text-slate-700 whitespace-nowrap">
                                    {formatDate(po.payoutDate)}
                                  </td>
                                  <td className="py-2 pr-4 text-slate-900 font-medium whitespace-nowrap">
                                    {po.paidToCustomerName || row.winnerNames}
                                  </td>
                                  <td className="py-2 pr-4 text-slate-600 whitespace-nowrap">
                                    {po.paymentMethod}
                                    {po.referenceNumber ? ` · ${po.referenceNumber}` : ''}
                                  </td>
                                  <td className="py-2 pr-4 text-slate-600">{po.remarks || '—'}</td>
                                  <td className="py-2 pr-4 text-right tabular-money font-medium text-slate-900 whitespace-nowrap">
                                    {formatINR(po.amount)}
                                  </td>
                                  <td className="py-2 text-right whitespace-nowrap">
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

      {/* Enroll Membership Slot Modal (Individual or Joint Max 2) */}
      <Modal
        open={enrollOpen}
        onClose={() => setEnrollOpen(false)}
        title="Enroll Membership Slot"
        subtitle={`${g.name} · Counts as 1 membership slot even for joint memberships`}
        maxWidth="lg"
      >
        <form onSubmit={handleEnrollSubmit} className="space-y-4">
          {enrollError && (
            <NoticeBanner tone="error" message={enrollError} onDismiss={() => setEnrollError(null)} />
          )}

          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => {
                setIsJointEnroll(false);
                setSecondaryCustomerId('');
              }}
              className={`py-2 text-xs font-medium rounded-md cursor-pointer ${
                !isJointEnroll ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Individual (1 Customer)
            </button>
            <button
              type="button"
              onClick={() => setIsJointEnroll(true)}
              className={`py-2 text-xs font-medium rounded-md cursor-pointer ${
                isJointEnroll ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Joint Slot (2 Customers Max)
            </button>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-medium text-slate-700">
                {isJointEnroll ? 'Primary Customer (1 of 2)' : 'Select Customer'}
              </label>
              <button
                type="button"
                onClick={() => setQuickAddTarget(quickAddTarget === 'primary' ? null : 'primary')}
                className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
              >
                + New customer
              </button>
            </div>
            <select
              value={primaryCustomerId}
              onChange={(e) => setPrimaryCustomerId(e.target.value)}
              required
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="">Choose an existing customer...</option>
              {allCustomers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.fullName} — {c.phone}
                </option>
              ))}
            </select>
          </div>

          {isJointEnroll && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium text-slate-700">
                  Joint Co-Member (2 of 2)
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setQuickAddTarget(quickAddTarget === 'secondary' ? null : 'secondary')
                  }
                  className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                >
                  + New customer
                </button>
              </div>
              <select
                value={secondaryCustomerId}
                onChange={(e) => setSecondaryCustomerId(e.target.value)}
                required
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Choose second joint customer...</option>
                {allCustomers
                  .filter((c) => c.id !== primaryCustomerId)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.fullName} — {c.phone}
                    </option>
                  ))}
              </select>
            </div>
          )}

          {quickAddTarget && quickAddTarget !== 'joint' && (
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-3">
              <p className="text-xs font-semibold text-slate-800">Quick-Add Customer Profile</p>
              <div className="grid sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  value={quickName}
                  onChange={(e) => setQuickName(e.target.value)}
                  placeholder="Full Name *"
                  className="px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg"
                />
                <input
                  type="tel"
                  value={quickPhone}
                  onChange={(e) => setQuickPhone(e.target.value)}
                  placeholder="Phone Number *"
                  className="px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <input
                type="email"
                value={quickEmail}
                onChange={(e) => setQuickEmail(e.target.value)}
                placeholder="Email (optional)"
                className="w-full px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setQuickAddTarget(null)}
                  className="px-3 py-1.5 text-xs text-slate-600 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleQuickCreateCustomer}
                  disabled={quickSaving || !quickName.trim() || !quickPhone.trim()}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-navy-900 rounded-md disabled:opacity-50 cursor-pointer"
                >
                  {quickSaving ? 'Adding...' : 'Create & Select'}
                </button>
              </div>
            </div>
          )}

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Joining Date</label>
              <input
                type="date"
                value={joiningDate}
                onChange={(e) => setJoiningDate(e.target.value)}
                required
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={enrollStatus}
                onChange={(e) => setEnrollStatus(e.target.value as MembershipStatus)}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="Active">Active</option>
                <option value="Pending">Pending</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Notes (Optional)</label>
            <input
              type="text"
              value={enrollNotes}
              onChange={(e) => setEnrollNotes(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setEnrollOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={enrollSaving}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-60 cursor-pointer"
            >
              {enrollSaving ? 'Enrolling...' : 'Enroll Membership Slot'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Add 2nd Joint Member Modal */}
      <Modal
        open={Boolean(addJointSlot)}
        onClose={() => setAddJointSlot(null)}
        title="Add Joint Co-Member"
        subtitle={
          addJointSlot
            ? `${g.name} · ${formatMembershipLabel(addJointSlot.membershipNumber)} (Maximum 2 customers per slot)`
            : ''
        }
        maxWidth="md"
      >
        <form onSubmit={handleAddJointSubmit} className="space-y-4">
          {addJointError && (
            <NoticeBanner
              tone="error"
              message={addJointError}
              onDismiss={() => setAddJointError(null)}
            />
          )}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-medium text-slate-700">Second Customer</label>
              <button
                type="button"
                onClick={() => setQuickAddTarget(quickAddTarget === 'joint' ? null : 'joint')}
                className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
              >
                + New customer
              </button>
            </div>
            <select
              value={addJointCustomerId}
              onChange={(e) => setAddJointCustomerId(e.target.value)}
              required
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="">Choose an existing customer...</option>
              {allCustomers
                .filter(
                  (c) => !addJointSlot?.customers.some((existing) => existing.customerId === c.id),
                )
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.fullName} — {c.phone}
                  </option>
                ))}
            </select>
          </div>

          {quickAddTarget === 'joint' && (
            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
              <input
                type="text"
                value={quickName}
                onChange={(e) => setQuickName(e.target.value)}
                placeholder="Full Name *"
                className="w-full px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg"
              />
              <input
                type="tel"
                value={quickPhone}
                onChange={(e) => setQuickPhone(e.target.value)}
                placeholder="Phone Number *"
                className="w-full px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setQuickAddTarget(null)}
                  className="text-xs text-slate-600 px-2 py-1"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleQuickCreateCustomer}
                  disabled={quickSaving || !quickName.trim() || !quickPhone.trim()}
                  className="px-3 py-1 text-xs font-medium text-white bg-navy-900 rounded-md"
                >
                  Create & Select
                </button>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-3 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setAddJointSlot(null)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={addJointSaving || !addJointCustomerId}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-60 cursor-pointer"
            >
              {addJointSaving ? 'Adding...' : 'Add Joint Member'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Edit Scheduled Auction Date Modal */}
      <Modal
        open={Boolean(scheduleAuction)}
        onClose={() => setScheduleAuction(null)}
        title={scheduleAuction ? `Edit Month ${scheduleAuction.monthNumber} Schedule` : 'Edit Schedule'}
        subtitle={g.name}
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
              onClick={() => setScheduleAuction(null)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={schedSaving}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
            >
              {schedSaving ? 'Saving...' : 'Update Schedule'}
            </button>
          </div>
        </form>
      </Modal>

      <FinalizeAuctionModal
        open={Boolean(finalizeAuction)}
        onClose={() => setFinalizeAuction(null)}
        onFinalized={() => {
          setSuccess('Auction finalized and calculation snapshot locked.');
          void loadDetail();
        }}
        auction={finalizeAuction}
        eligibleMemberships={eligibleWinners}
      />

      {collections && (
        <PaymentRecordModal
          open={Boolean(paymentModal)}
          onClose={() => setPaymentModal(null)}
          onSaved={() => {
            setSuccess(
              paymentModal?.editingEntry
                ? 'Payment record updated.'
                : 'Manual payment entry recorded.',
            );
            void loadCollections();
            void loadDetail();
          }}
          chitGroupId={g.id}
          chitGroupName={g.name}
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
          setSuccess('Winner payout recorded.');
          void loadDetail();
        }}
        payoutRow={payoutModalRow}
      />

      <ConfirmDialog
        open={Boolean(removeJoint)}
        onClose={() => setRemoveJoint(null)}
        onConfirm={handleConfirmRemoveJoint}
        busy={removeBusy}
        variant="danger"
        title="Remove Joint Co-Member"
        message={
          removeJoint
            ? `Remove ${removeJoint.customerName} from ${formatMembershipLabel(removeJoint.membershipNumber)}? The membership slot and payment history will remain intact for the other co-member.`
            : ''
        }
        confirmLabel="Remove Member"
      />

      <ConfirmDialog
        open={Boolean(statusDialog)}
        onClose={() => setStatusDialog(null)}
        onConfirm={handleUpdateGroupStatus}
        busy={statusBusy}
        title="Close Chit Group"
        message={`Mark "${g.name}" as Closed? Existing memberships, finalized auctions, payment history, and payout records will remain available for reference.`}
        confirmLabel="Close Chit Group"
      />

      <DocumentViewerModal file={viewFile} onClose={() => setViewFile(null)} />
    </div>
  );
}

function CollectionRowGroup({
  row,
  isExpanded,
  onToggle,
  onRecord,
  onEdit,
  onViewReceipt,
}: {
  row: MembershipCollectionRow;
  isExpanded: boolean;
  onToggle: () => void;
  onRecord: () => void;
  onEdit: (entry: PaymentEntry) => void;
  onViewReceipt: (fileId: string, name: string) => void;
}) {
  return (
    <>
      <tr className="hover:bg-slate-50/70">
        <td className="py-3.5 px-4">
          <button
            type="button"
            onClick={onToggle}
            aria-label="Toggle payment history"
            className="text-slate-400 hover:text-slate-800 cursor-pointer"
          >
            {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          </button>
        </td>
        <td className="py-3.5 px-4">
          <p className="font-medium text-slate-900">
            {formatMembershipLabel(row.membershipNumber)} ·{' '}
            {row.customers.map((c) => c.fullName).join(' & ')}
          </p>
          <p className="text-xs text-slate-500 mt-0.5">
            {row.isJoint ? 'Joint Slot' : 'Individual'} · {row.payments.length} entr
            {row.payments.length === 1 ? 'y' : 'ies'}
            {row.membershipStatus === 'Withdrawn' ? ' · Withdrawn' : ''}
          </p>
        </td>
        <td className="py-3.5 px-4 text-right tabular-money text-slate-700 whitespace-nowrap">
          {formatINR(row.expectedAmount)}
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
      {isExpanded && (
        <tr>
          <td colSpan={7} className="bg-slate-50 px-8 py-4 border-t border-slate-100">
            {row.payments.length === 0 ? (
              <p className="text-xs text-slate-500">No payments recorded for this month yet.</p>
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
                      <td className="py-2 pr-4 text-slate-700 whitespace-nowrap">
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
