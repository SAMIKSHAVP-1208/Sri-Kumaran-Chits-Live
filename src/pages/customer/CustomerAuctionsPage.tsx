import { useEffect, useState } from 'react';
import { EmptyState, NoticeBanner, TableSkeleton } from '../../components/UiStates';
import { apiGet } from '../../services/api';
import { formatDate, formatINR, getStatusTextClass } from '../../utils/formatters';

interface CustomerAuction {
  id: string;
  chitGroupName: string;
  monthNumber: number;
  scheduledDate: string;
  actualAuctionDate: string | null;
  status: string;
  isSpecialMonth: boolean;
  isMyWin: boolean;
  resultLabel: string;
  interestAmount: string;
  discountAmount: string;
  afterDiscountAmount: string;
  monthlyPayPerSlot: string;
  ownerCommission: string;
  cashInHand: string;
}

export function CustomerAuctionsPage() {
  const [auctions, setAuctions] = useState<CustomerAuction[]>([]);
  const [groupFilter, setGroupFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiGet<{ auctions: CustomerAuction[] }>('/api/customer/auctions')
      .then((res) => setAuctions(res.auctions))
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load auction history.'))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl">
        <TableSkeleton rows={5} cols={7} />
      </div>
    );
  }
  if (error) return <NoticeBanner tone="error" message={error} />;

  const groupNames = [...new Set(auctions.map((a) => a.chitGroupName))];
  const filtered =
    groupFilter === 'all' ? auctions : auctions.filter((a) => a.chitGroupName === groupFilter);

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Auction History</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Schedule and finalized calculation details for chit groups you participate in.
          </p>
        </div>
        {groupNames.length > 1 && (
          <select
            value={groupFilter}
            onChange={(e) => setGroupFilter(e.target.value)}
            className="px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="all">All My Chits</option>
            {groupNames.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        )}
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="No auctions available"
          description="Auction schedules and outcomes for your enrolled chit groups will appear here."
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                <th className="py-3 px-6">Chit Name</th>
                <th className="py-3 px-4">Month</th>
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-4">Winning Membership</th>
                <th className="py-3 px-4 text-right">Discount</th>
                <th className="py-3 px-4 text-right">Monthly Pay</th>
                <th className="py-3 px-4 text-right">Cash in Hand</th>
                <th className="py-3 px-6">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((a) => (
                <tr key={a.id} className={a.isMyWin ? 'bg-blue-50/40' : undefined}>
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
                    {formatDate(a.actualAuctionDate || a.scheduledDate)}
                  </td>
                  <td
                    className={`py-3 px-4 whitespace-nowrap ${
                      a.isMyWin ? 'font-semibold text-blue-700' : 'text-slate-700'
                    }`}
                  >
                    {a.resultLabel}
                  </td>
                  <td className="py-3 px-4 text-right tabular-money text-slate-600 whitespace-nowrap">
                    {formatINR(a.discountAmount)}
                  </td>
                  <td className="py-3 px-4 text-right tabular-money font-medium text-slate-900 whitespace-nowrap">
                    {formatINR(a.monthlyPayPerSlot)}
                  </td>
                  <td className="py-3 px-4 text-right tabular-money font-medium text-emerald-700 whitespace-nowrap">
                    {formatINR(a.cashInHand)}
                  </td>
                  <td className={`py-3 px-6 text-xs whitespace-nowrap ${getStatusTextClass(a.status)}`}>
                    {a.status}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
