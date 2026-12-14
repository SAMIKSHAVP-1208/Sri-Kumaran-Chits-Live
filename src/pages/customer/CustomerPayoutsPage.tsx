import { useEffect, useState } from 'react';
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

interface CustomerPayoutRow {
  auctionId: string;
  chitGroupName: string;
  monthNumber: number;
  auctionDate: string;
  membershipNumber: number;
  isJoint: boolean;
  cashInHand: string;
  myCashInHand: string;
  totalPaid: string;
  myTotalPaid: string;
  remainingBalance: string;
  myRemainingBalance: string;
  status: string;
  payouts: Array<{
    id: string;
    paidToCustomerName: string | null;
    amount: string;
    payoutDate: string;
    paymentMethod: string;
    referenceNumber: string;
    remarks: string;
    proofFileId: string | null;
    proofFileName: string | null;
  }>;
}

export function CustomerPayoutsPage() {
  const [payouts, setPayouts] = useState<CustomerPayoutRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewFile, setViewFile] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    apiGet<{ payouts: CustomerPayoutRow[] }>('/api/customer/payouts')
      .then((res) => setPayouts(res.payouts))
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load payouts.'))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl">
        <TableSkeleton rows={4} cols={5} />
      </div>
    );
  }
  if (error) return <NoticeBanner tone="error" message={error} />;

  return (
    <div className="space-y-4">
      {payouts.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl">
          <EmptyState
            title="No payout records yet"
            description="When your individual or shared joint membership is assigned as a monthly Payout Recipient, your calculated Cash in Hand and disbursement history will appear here."
          />
        </div>
      ) : (
        payouts.map((row) => (
          <section
            key={row.auctionId}
            className="bg-white border border-slate-200 rounded-xl overflow-hidden"
          >
            <div className="px-6 py-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {row.chitGroupName} · Month {row.monthNumber}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5 inline-flex items-center gap-1.5">
                  <span>{formatMembershipLabel(row.membershipNumber)}</span>
                  {row.isJoint && (
                    <span className="inline-flex items-center px-1.5 py-0.5 text-[11px] font-medium rounded bg-blue-50 text-blue-700 border border-blue-200">
                      Joint · 50/50
                    </span>
                  )}
                  <span>· Payout Date {formatDate(row.auctionDate)}</span>
                </p>
              </div>
              <span className={`text-sm ${getStatusTextClass(row.status)}`}>{row.status}</span>
            </div>

            <div className="grid grid-cols-3 gap-4 px-6 py-4 border-b border-slate-100 text-sm">
              <div>
                <p className="text-xs text-slate-500">
                  {row.isJoint ? 'Your Payout Share (50%)' : 'Calculated Cash in Hand'}
                </p>
                <p className="tabular-money font-semibold text-slate-900 mt-0.5">
                  {formatINR(row.isJoint ? row.myCashInHand : row.cashInHand)}
                </p>
                {row.isJoint && (
                  <p className="text-[11px] text-slate-500 tabular-money mt-0.5">
                    Slot total: {formatINR(row.cashInHand)}
                  </p>
                )}
              </div>
              <div>
                <p className="text-xs text-slate-500">
                  {row.isJoint ? 'Paid to You' : 'Amount Paid'}
                </p>
                <p className="tabular-money font-semibold text-emerald-700 mt-0.5">
                  {formatINR(row.isJoint ? row.myTotalPaid : row.totalPaid)}
                </p>
                {row.isJoint && (
                  <p className="text-[11px] text-slate-500 tabular-money mt-0.5">
                    Slot total: {formatINR(row.totalPaid)}
                  </p>
                )}
              </div>
              <div>
                <p className="text-xs text-slate-500">
                  {row.isJoint ? 'Your Remaining Share' : 'Remaining Payout'}
                </p>
                <p className="tabular-money font-semibold text-slate-900 mt-0.5">
                  {formatINR(row.isJoint ? row.myRemainingBalance : row.remainingBalance)}
                </p>
                {row.isJoint && (
                  <p className="text-[11px] text-slate-500 tabular-money mt-0.5">
                    Slot total: {formatINR(row.remainingBalance)}
                  </p>
                )}
              </div>
            </div>

            {row.payouts.length === 0 ? (
              <p className="px-6 py-5 text-xs text-slate-500">
                Payout disbursement has not been recorded yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-left text-slate-500 border-b border-slate-200">
                      <th className="py-2.5 px-6">Payout Date</th>
                      <th className="py-2.5 px-4">Paid To</th>
                      <th className="py-2.5 px-4">Method & Ref</th>
                      <th className="py-2.5 px-4">Remarks</th>
                      <th className="py-2.5 px-4 text-right">Amount</th>
                      <th className="py-2.5 px-6 text-right">Receipt</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {row.payouts.map((po) => (
                      <tr key={po.id}>
                        <td className="py-3 px-6 whitespace-nowrap">{formatDate(po.payoutDate)}</td>
                        <td className="py-3 px-4 font-medium text-slate-900 whitespace-nowrap">
                          {po.paidToCustomerName || '—'}
                        </td>
                        <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                          {po.paymentMethod}
                          {po.referenceNumber ? ` · ${po.referenceNumber}` : ''}
                        </td>
                        <td className="py-3 px-4 text-slate-600">{po.remarks || '—'}</td>
                        <td className="py-3 px-4 text-right tabular-money font-medium text-slate-900 whitespace-nowrap">
                          {formatINR(po.amount)}
                        </td>
                        <td className="py-3 px-6 text-right whitespace-nowrap">
                          {po.proofFileId ? (
                            <button
                              type="button"
                              onClick={() =>
                                setViewFile({
                                  id: po.proofFileId!,
                                  name: po.proofFileName || 'Payout Receipt',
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
              </div>
            )}
          </section>
        ))
      )}

      <DocumentViewerModal file={viewFile} onClose={() => setViewFile(null)} />
    </div>
  );
}
