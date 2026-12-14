import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, FileText } from 'lucide-react';
import { DocumentViewerModal } from '../../components/DocumentViewerModal';
import { EmptyState, NoticeBanner, TableSkeleton } from '../../components/UiStates';
import { apiGet } from '../../services/api';
import {
  formatDate,
  formatINR,
  formatMembershipLabel,
  getStatusTextClass,
} from '../../utils/formatters';

interface CustomerPaymentRow {
  key: string;
  chitGroupName: string;
  membershipNumber: number;
  isJoint: boolean;
  monthNumber: number;
  dueDate: string;
  expectedAmount: string;
  myExpectedAmount: string;
  totalPaid: string;
  myPaidAmount: string;
  remainingBalance: string;
  myRemainingBalance: string;
  excessAmount: string;
  status: string;
  lastPaymentDate: string | null;
  payments: Array<{
    id: string;
    paidByCustomerName: string;
    amount: string;
    paymentDate: string;
    paymentMethod: string;
    referenceNumber: string;
    remarks: string;
    receiptFileId: string | null;
    receiptFileName: string | null;
  }>;
}

export function CustomerPaymentsPage() {
  const [rows, setRows] = useState<CustomerPaymentRow[]>([]);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewFile, setViewFile] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    apiGet<{ payments: CustomerPaymentRow[] }>('/api/customer/payments')
      .then((res) => setRows(res.payments))
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load payments.'))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl">
        <TableSkeleton rows={5} cols={6} />
      </div>
    );
  }
  if (error) return <NoticeBanner tone="error" message={error} />;

  return (
    <div className="space-y-4">
      <NoticeBanner
        tone="info"
        message="This statement is read-only. Monthly chit contributions are made directly with Sri Kumaran Chits via Cash, UPI, or Bank Transfer and manually updated here by our administrator."
      />

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">My Payment Statements</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Expand any row to inspect individual partial payments, who paid (for joint slots), and
            download receipts uploaded by admin.
          </p>
        </div>

        {rows.length === 0 ? (
          <EmptyState
            title="No payment statements yet"
            description="Your monthly installment dues and payment records will appear once a monthly schedule is finalized or a payment is recorded."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                  <th className="py-3 px-4 w-8" />
                  <th className="py-3 px-4">Chit Name / Slot</th>
                  <th className="py-3 px-4">Month</th>
                  <th className="py-3 px-4 text-right">Expected</th>
                  <th className="py-3 px-4 text-right">Paid</th>
                  <th className="py-3 px-4 text-right">Balance</th>
                  <th className="py-3 px-4">Last Payment</th>
                  <th className="py-3 px-6">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => {
                  const open = expandedKey === r.key;
                  return (
                    <CustomerPaymentRowGroup
                      key={r.key}
                      row={r}
                      open={open}
                      onToggle={() => setExpandedKey(open ? null : r.key)}
                      onViewReceipt={(id, name) => setViewFile({ id, name })}
                    />
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <DocumentViewerModal file={viewFile} onClose={() => setViewFile(null)} />
    </div>
  );
}

function CustomerPaymentRowGroup({
  row,
  open,
  onToggle,
  onViewReceipt,
}: {
  row: CustomerPaymentRow;
  open: boolean;
  onToggle: () => void;
  onViewReceipt: (id: string, name: string) => void;
}) {
  return (
    <>
      <tr className="hover:bg-slate-50/70 cursor-pointer" onClick={onToggle}>
        <td className="py-3.5 px-4 text-slate-400">
          {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        </td>
        <td className="py-3.5 px-4 whitespace-nowrap">
          <p className="font-medium text-slate-900">{row.chitGroupName}</p>
          <p className="text-xs text-slate-500 mt-0.5 inline-flex items-center gap-1.5">
            <span>{formatMembershipLabel(row.membershipNumber)}</span>
            {row.isJoint && (
              <span className="inline-flex items-center px-1.5 py-0.5 text-[11px] font-medium rounded bg-blue-50 text-blue-700 border border-blue-200">
                Joint · 50/50
              </span>
            )}
          </p>
        </td>
        <td className="py-3.5 px-4 whitespace-nowrap tabular-nums">
          <span>Month {row.monthNumber}</span>
          <span className="block text-xs text-slate-500">Due {formatDate(row.dueDate)}</span>
        </td>
        <td className="py-3.5 px-4 text-right tabular-money text-slate-700 whitespace-nowrap">
          {formatINR(row.isJoint ? row.myExpectedAmount : row.expectedAmount)}
          {row.isJoint && (
            <span className="block text-[11px] text-slate-500">
              Slot: {formatINR(row.expectedAmount)}
            </span>
          )}
        </td>
        <td className="py-3.5 px-4 text-right tabular-money font-medium text-emerald-700 whitespace-nowrap">
          {formatINR(row.isJoint ? row.myPaidAmount : row.totalPaid)}
          {row.isJoint && (
            <span className="block text-[11px] font-normal text-slate-500">
              Slot: {formatINR(row.totalPaid)}
            </span>
          )}
        </td>
        <td className="py-3.5 px-4 text-right tabular-money font-semibold text-slate-900 whitespace-nowrap">
          {formatINR(row.isJoint ? row.myRemainingBalance : row.remainingBalance)}
          {row.isJoint && (
            <span className="block text-[11px] font-normal text-slate-500">
              Slot: {formatINR(row.remainingBalance)}
            </span>
          )}
        </td>
        <td className="py-3.5 px-4 text-slate-600 whitespace-nowrap">
          {formatDate(row.lastPaymentDate)}
        </td>
        <td className={`py-3.5 px-6 text-xs whitespace-nowrap ${getStatusTextClass(row.status)}`}>
          {row.status}
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={8} className="bg-slate-50 px-8 py-4 border-t border-slate-100">
            {row.payments.length === 0 ? (
              <p className="text-xs text-slate-500">No payments recorded for this month yet.</p>
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b border-slate-200">
                    <th className="py-2 pr-4">Payment Date</th>
                    <th className="py-2 pr-4">Paid By</th>
                    <th className="py-2 pr-4">Method & Ref</th>
                    <th className="py-2 pr-4">Remarks</th>
                    <th className="py-2 pr-4 text-right">Amount</th>
                    <th className="py-2 text-right">Receipt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70">
                  {row.payments.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2 pr-4 whitespace-nowrap">{formatDate(p.paymentDate)}</td>
                      <td className="py-2 pr-4 font-medium text-slate-900 whitespace-nowrap">
                        {p.paidByCustomerName}
                      </td>
                      <td className="py-2 pr-4 text-slate-600 whitespace-nowrap">
                        {p.paymentMethod}
                        {p.referenceNumber ? ` · ${p.referenceNumber}` : ''}
                      </td>
                      <td className="py-2 pr-4 text-slate-600">{p.remarks || '—'}</td>
                      <td className="py-2 pr-4 text-right tabular-money font-medium text-slate-900 whitespace-nowrap">
                        {formatINR(p.amount)}
                      </td>
                      <td className="py-2 text-right whitespace-nowrap">
                        {p.receiptFileId ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onViewReceipt(
                                p.receiptFileId!,
                                p.receiptFileName || 'Payment Receipt',
                              );
                            }}
                            className="inline-flex items-center gap-1 text-blue-700 hover:underline cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            View / Download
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
          </td>
        </tr>
      )}
    </>
  );
}
