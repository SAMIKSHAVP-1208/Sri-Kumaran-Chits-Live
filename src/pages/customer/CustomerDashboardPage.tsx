import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileText } from 'lucide-react';
import { DocumentViewerModal } from '../../components/DocumentViewerModal';
import { EmptyState, NoticeBanner, TableSkeleton } from '../../components/UiStates';
import { apiGet } from '../../services/api';
import {
  formatDate,
  formatINR,
  formatMembershipLabel,
  getStatusTextClass,
} from '../../utils/formatters';

interface CustomerDashboardSlot {
  id: string;
  chitGroupName: string;
  chitType?: 'auction' | 'fixed';
  chitAmount: string;
  durationMonths: number;
  totalSlots: number;
  chitStatus: string;
  membershipNumber: number;
  membershipStatus: string;
  isJoint: boolean;
  coMemberName: string | null;
  currentMonthNumber: number | null;
  isEstimatedMonthlyPay: boolean;
  currentSlotMonthlyPay: string | null;
  myMonthlyShare: string | null;
  wonMonthNumber: number | null;
  wonSlotCashInHand: string | null;
  myPayoutShare: string | null;
}

interface CustomerDashboardData {
  summary: {
    activeChits: number;
    upcomingAuctions: number;
    totalMonthlyDues: string;
    totalAmountPaid: string;
    outstandingBalance: string;
    hasJointMembership: boolean;
  };
  mySlots: CustomerDashboardSlot[];
  upcomingAuctions: Array<{
    key: string;
    id: string;
    chitGroupName: string;
    chitType?: 'auction' | 'fixed';
    membershipNumber: number;
    isJoint: boolean;
    monthNumber: number;
    scheduledDate: string;
    dueDate: string;
    isSpecialMonth: boolean;
    monthlyPayPerSlot: string;
    myMonthlyShare: string;
    cashInHand: string;
    myPayoutShare: string;
  }>;
  recentPayments: Array<{
    id: string;
    chitGroupName: string;
    monthNumber: number;
    membershipNumber: number;
    isJoint: boolean;
    paidByCustomerName: string;
    amount: string;
    paymentDate: string;
    paymentMethod: string;
    referenceNumber: string;
    receiptFileId: string | null;
    receiptFileName: string | null;
  }>;
}

export function CustomerDashboardPage() {
  const [data, setData] = useState<CustomerDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewFile, setViewFile] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    apiGet<CustomerDashboardData>('/api/customer/dashboard')
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load dashboard.'))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl">
        <TableSkeleton rows={5} cols={4} />
      </div>
    );
  }
  if (error || !data) {
    return <NoticeBanner tone="error" message={error ?? 'Unable to load dashboard.'} />;
  }

  const hasAuctionGroups =
    data.mySlots.some((s) => s.chitType !== 'fixed') ||
    data.upcomingAuctions.some((a) => a.chitType !== 'fixed');
  const hasFixedGroups =
    data.mySlots.some((s) => s.chitType === 'fixed') ||
    data.upcomingAuctions.some((a) => a.chitType === 'fixed');
  const isPureAuction = hasAuctionGroups && !hasFixedGroups;

  const shareHint = data.summary.hasJointMembership ? '50% share on joint slots' : undefined;
  const cards = [
    { label: 'Active Chits', value: String(data.summary.activeChits), link: '/customer/chits' },
    {
      label: isPureAuction ? 'Upcoming Auctions' : 'Upcoming Schedule',
      value: String(data.summary.upcomingAuctions),
      link: '/customer/auctions',
    },
    {
      label: 'Total Monthly Dues',
      value: formatINR(data.summary.totalMonthlyDues),
      hint: shareHint,
      money: true,
      link: '/customer/payments',
    },
    {
      label: 'Total Amount Paid',
      value: formatINR(data.summary.totalAmountPaid),
      hint: shareHint,
      money: true,
      link: '/customer/payments',
    },
    {
      label: 'Outstanding Balance',
      value: formatINR(data.summary.outstandingBalance),
      hint: shareHint,
      money: true,
      link: '/customer/payments',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">
        {cards.map((c) => (
          <Link
            key={c.label}
            to={c.link}
            className="bg-white border border-slate-200 rounded-xl p-5 hover:border-slate-300 transition-colors"
          >
            <p className="text-xs font-medium text-slate-500">{c.label}</p>
            <p
              className={`mt-2 text-2xl font-semibold text-slate-900 tracking-tight truncate ${
                c.money ? 'tabular-money text-xl' : 'tabular-nums'
              }`}
            >
              {c.value}
            </p>
            {c.hint && <p className="text-[11px] text-blue-700 mt-1">{c.hint}</p>}
          </Link>
        ))}
      </div>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">My Enrolled Slots</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Assigned slot numbers and your installment and payout share. Joint slots are split
              50/50.
            </p>
          </div>
          <Link
            to="/customer/chits"
            className="text-xs font-medium text-blue-700 hover:text-blue-800"
          >
            All chits
          </Link>
        </div>
        {data.mySlots.length === 0 ? (
          <EmptyState
            title="No enrolled slots yet"
            description="Once the administrator assigns you to a chit group slot, it will appear here."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Chit Name</th>
                  <th className="py-3 px-4">Slot #</th>
                  <th className="py-3 px-4">Share</th>
                  <th className="py-3 px-4 text-right">Monthly Installment</th>
                  <th className="py-3 px-4 text-right">Slot Payout</th>
                  <th className="py-3 px-6">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.mySlots.map((slot) => {
                  const isFixed = slot.chitType === 'fixed';
                  return (
                  <tr key={slot.id}>
                    <td className="py-3.5 px-6 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <p className="font-medium text-slate-900">{slot.chitGroupName}</p>
                        <span
                          className={`inline-flex items-center px-1.5 py-0.5 text-[11px] font-medium rounded border ${
                            isFixed
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-blue-50 text-blue-700 border-blue-200'
                          }`}
                        >
                          {isFixed ? 'Fixed' : 'Auction'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5 tabular-money">
                        {formatINR(slot.chitAmount)} · {slot.totalSlots} slots
                      </p>
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap tabular-nums">
                      <div className="inline-flex items-center gap-2 font-medium text-slate-900">
                        <span>{formatMembershipLabel(slot.membershipNumber)}</span>
                        {slot.isJoint && (
                          <span className="inline-flex items-center px-1.5 py-0.5 text-[11px] font-medium rounded bg-blue-50 text-blue-700 border border-blue-200">
                            Joint
                          </span>
                        )}
                      </div>
                      {slot.isJoint && slot.coMemberName && (
                        <p className="text-xs text-slate-500 mt-0.5">
                          Shared with {slot.coMemberName}
                        </p>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-xs whitespace-nowrap text-slate-600">
                      {slot.isJoint ? '50% (Joint 50/50)' : '100% (Individual)'}
                    </td>
                    <td className="py-3.5 px-4 text-right tabular-money whitespace-nowrap">
                      {slot.myMonthlyShare ? (
                        <>
                          <span className="font-medium text-slate-900">
                            {formatINR(slot.myMonthlyShare)}
                          </span>
                          <span className="block text-[11px] text-slate-500">
                            {slot.isJoint && slot.currentSlotMonthlyPay
                              ? `50% of ${formatINR(slot.currentSlotMonthlyPay)} slot`
                              : slot.currentMonthNumber
                                ? `${slot.isEstimatedMonthlyPay ? 'Est. ' : ''}Month ${slot.currentMonthNumber}`
                                : ''}
                          </span>
                        </>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right tabular-money whitespace-nowrap">
                      {slot.myPayoutShare && slot.wonMonthNumber ? (
                        <>
                          <span className="font-semibold text-emerald-700">
                            {formatINR(slot.myPayoutShare)}
                          </span>
                          <span className="block text-[11px] text-slate-500">
                            Payout Month {slot.wonMonthNumber}
                            {slot.isJoint && slot.wonSlotCashInHand
                              ? ` · 50% of ${formatINR(slot.wonSlotCashInHand)}`
                              : ''}
                          </span>
                        </>
                      ) : (
                        <span className="text-xs text-slate-400">Pending payout</span>
                      )}
                    </td>
                    <td
                      className={`py-3.5 px-6 text-xs whitespace-nowrap ${getStatusTextClass(slot.membershipStatus)}`}
                    >
                      {slot.membershipStatus}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">
            {isPureAuction
              ? 'Upcoming Auctions'
              : hasAuctionGroups
                ? 'Monthly Schedule & Auctions'
                : 'Monthly Schedule'}
          </h2>
          <Link
            to="/customer/auctions"
            className="text-xs font-medium text-blue-700 hover:text-blue-800"
          >
            View schedule
          </Link>
        </div>
        {data.upcomingAuctions.length === 0 ? (
          <EmptyState
            title="No upcoming scheduled months"
            description="Monthly contribution and payout schedules for your enrolled chit groups will appear here."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Chit Name</th>
                  <th className="py-3 px-4">Slot #</th>
                  <th className="py-3 px-4">Month</th>
                  <th className="py-3 px-4">{isPureAuction ? 'Auction Date' : 'Payout Date'}</th>
                  <th className="py-3 px-4">Due Date</th>
                  <th className="py-3 px-4 text-right">Est. Monthly Share</th>
                  <th className="py-3 px-6 text-right">Est. Payout Share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.upcomingAuctions.map((a) => {
                  const isFixed = a.chitType === 'fixed';
                  return (
                  <tr key={a.key}>
                    <td className="py-3 px-6 font-medium text-slate-900 whitespace-nowrap">
                      <span>{a.chitGroupName}</span>
                      <span
                        className={`ml-2 inline-flex items-center px-1.5 py-0.5 text-[11px] font-medium rounded border ${
                          isFixed
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-blue-50 text-blue-700 border-blue-200'
                        }`}
                      >
                        {isFixed ? 'Fixed' : 'Auction'}
                      </span>
                    </td>
                    <td className="py-3 px-4 tabular-nums whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5 text-slate-700">
                        <span>{formatMembershipLabel(a.membershipNumber)}</span>
                        {a.isJoint && (
                          <span className="inline-flex items-center px-1.5 py-0.5 text-[11px] font-medium rounded bg-blue-50 text-blue-700 border border-blue-200">
                            Joint
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="py-3 px-4 tabular-nums whitespace-nowrap">
                      Month {a.monthNumber}
                    </td>
                    <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                      {formatDate(a.scheduledDate)}
                    </td>
                    <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                      {formatDate(a.dueDate)}
                    </td>
                    <td className="py-3 px-4 text-right tabular-money font-medium whitespace-nowrap">
                      {formatINR(a.myMonthlyShare)}
                      {a.isJoint && (
                        <span className="block text-[11px] font-normal text-slate-500">
                          of {formatINR(a.monthlyPayPerSlot)} slot
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-6 text-right tabular-money font-medium text-emerald-700 whitespace-nowrap">
                      {formatINR(a.myPayoutShare)}
                      {a.isJoint && (
                        <span className="block text-[11px] font-normal text-slate-500">
                          of {formatINR(a.cashInHand)} slot
                        </span>
                      )}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Recent Payment History</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Read-only ledger recorded by the administrator.
            </p>
          </div>
          <Link
            to="/customer/payments"
            className="text-xs font-medium text-blue-700 hover:text-blue-800"
          >
            All payments
          </Link>
        </div>
        {data.recentPayments.length === 0 ? (
          <EmptyState
            title="No payments recorded yet"
            description="Payments received by our office for your individual or joint membership will appear here with receipts once entered."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Date</th>
                  <th className="py-3 px-4">Chit Name</th>
                  <th className="py-3 px-4">Slot / Month</th>
                  <th className="py-3 px-4">Paid By</th>
                  <th className="py-3 px-4">Method</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                  <th className="py-3 px-6 text-right">Receipt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.recentPayments.map((p) => (
                  <tr key={p.id}>
                    <td className="py-3 px-6 text-slate-600 whitespace-nowrap">
                      {formatDate(p.paymentDate)}
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-900 whitespace-nowrap">
                      {p.chitGroupName}
                    </td>
                    <td className="py-3 px-4 text-slate-600 tabular-nums whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5">
                        <span>{formatMembershipLabel(p.membershipNumber)}</span>
                        {p.isJoint && (
                          <span className="inline-flex items-center px-1.5 py-0.5 text-[11px] font-medium rounded bg-blue-50 text-blue-700 border border-blue-200">
                            Joint
                          </span>
                        )}
                        <span>· Month {p.monthNumber}</span>
                      </span>
                    </td>
                    <td className="py-3 px-4 text-slate-800 whitespace-nowrap">
                      {p.paidByCustomerName}
                    </td>
                    <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                      {p.paymentMethod}
                      {p.referenceNumber ? ` · ${p.referenceNumber}` : ''}
                    </td>
                    <td className="py-3 px-4 text-right tabular-money font-medium text-slate-900 whitespace-nowrap">
                      {formatINR(p.amount)}
                    </td>
                    <td className="py-3 px-6 text-right whitespace-nowrap">
                      {p.receiptFileId ? (
                        <button
                          type="button"
                          onClick={() =>
                            setViewFile({
                              id: p.receiptFileId!,
                              name: p.receiptFileName || 'Payment Receipt',
                            })
                          }
                          className="inline-flex items-center gap-1 text-xs text-blue-700 hover:underline cursor-pointer"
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
          </div>
        )}
      </section>

      <DocumentViewerModal file={viewFile} onClose={() => setViewFile(null)} />
    </div>
  );
}
