import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileText } from 'lucide-react';
import { DocumentViewerModal } from '../../components/DocumentViewerModal';
import { EmptyState, NoticeBanner, TableSkeleton } from '../../components/UiStates';
import { apiGet } from '../../services/api';
import { formatDate, formatINR, formatMembershipLabel } from '../../utils/formatters';

interface CustomerDashboardData {
  summary: {
    activeChits: number;
    upcomingAuctions: number;
    totalMonthlyDues: string;
    totalAmountPaid: string;
    outstandingBalance: string;
  };
  upcomingAuctions: Array<{
    id: string;
    chitGroupName: string;
    monthNumber: number;
    scheduledDate: string;
    dueDate: string;
    isSpecialMonth: boolean;
    monthlyPayPerSlot: string;
  }>;
  recentPayments: Array<{
    id: string;
    chitGroupName: string;
    monthNumber: number;
    membershipNumber: number;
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

  const cards = [
    { label: 'Active Chits', value: String(data.summary.activeChits), link: '/customer/chits' },
    {
      label: 'Upcoming Auctions',
      value: String(data.summary.upcomingAuctions),
      link: '/customer/auctions',
    },
    {
      label: 'Total Monthly Dues',
      value: formatINR(data.summary.totalMonthlyDues),
      money: true,
      link: '/customer/payments',
    },
    {
      label: 'Total Amount Paid',
      value: formatINR(data.summary.totalAmountPaid),
      money: true,
      link: '/customer/payments',
    },
    {
      label: 'Outstanding Balance',
      value: formatINR(data.summary.outstandingBalance),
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
          </Link>
        ))}
      </div>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Upcoming Auctions</h2>
          <Link
            to="/customer/auctions"
            className="text-xs font-medium text-blue-700 hover:text-blue-800"
          >
            View history
          </Link>
        </div>
        {data.upcomingAuctions.length === 0 ? (
          <EmptyState
            title="No upcoming auctions"
            description="Scheduled auctions for your enrolled chit groups will appear here."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Chit Name</th>
                  <th className="py-3 px-4">Month</th>
                  <th className="py-3 px-4">Auction Date</th>
                  <th className="py-3 px-4">Due Date</th>
                  <th className="py-3 px-6 text-right">Est. Monthly Pay</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.upcomingAuctions.map((a) => (
                  <tr key={a.id}>
                    <td className="py-3 px-6 font-medium text-slate-900 whitespace-nowrap">
                      {a.chitGroupName}
                    </td>
                    <td className="py-3 px-4 tabular-nums whitespace-nowrap">
                      Month {a.monthNumber}
                      {a.isSpecialMonth && (
                        <span className="text-xs text-gold-600 ml-1.5">· Special</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                      {formatDate(a.scheduledDate)}
                    </td>
                    <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                      {formatDate(a.dueDate)}
                    </td>
                    <td className="py-3 px-6 text-right tabular-money font-medium whitespace-nowrap">
                      {formatINR(a.monthlyPayPerSlot)}
                    </td>
                  </tr>
                ))}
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
                      {formatMembershipLabel(p.membershipNumber)} · Month {p.monthNumber}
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
