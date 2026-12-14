import { useEffect, useState } from 'react';
import { EmptyState, NoticeBanner, TableSkeleton } from '../../components/UiStates';
import { apiGet } from '../../services/api';
import {
  formatDate,
  formatINR,
  formatMembershipLabel,
  getStatusTextClass,
} from '../../utils/formatters';

interface CustomerChit {
  id: string;
  chitGroupName: string;
  chitType?: 'auction' | 'fixed';
  chitAmount: string;
  durationMonths: number;
  totalSlots: number;
  startDate: string;
  chitStatus: string;
  membershipNumber: number;
  joiningDate: string;
  membershipStatus: string;
  isJoint: boolean;
  currentSlotMonthlyPay: string | null;
  myMonthlyShare: string | null;
  wonMonthNumber: number | null;
  wonSlotCashInHand: string | null;
  myPayoutShare: string | null;
  jointCoMember: { fullName: string; phone: string; isActive: boolean } | null;
}

export function CustomerChitsPage() {
  const [chits, setChits] = useState<CustomerChit[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiGet<{ chits: CustomerChit[] }>('/api/customer/chits')
      .then((res) => setChits(res.chits))
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load your chits.'))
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
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-200">
        <h2 className="text-sm font-semibold text-slate-900">My Chit Memberships</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Individual and shared joint chit memberships linked to your customer profile.
        </p>
      </div>
      {chits.length === 0 ? (
        <EmptyState
          title="No chit memberships enrolled yet"
          description="Once an administrator enrolls you into a chit group, your membership details will appear here."
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                <th className="py-3 px-6">Chit Name</th>
                <th className="py-3 px-4 text-right">Chit Amount</th>
                <th className="py-3 px-4 text-right">Duration</th>
                <th className="py-3 px-4">Slot #</th>
                <th className="py-3 px-4 text-right">Monthly Share</th>
                <th className="py-3 px-4">Joining Date</th>
                <th className="py-3 px-4">Ownership / Joint Member</th>
                <th className="py-3 px-6">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {chits.map((c) => {
                const isFixed = c.chitType === 'fixed';
                return (
                <tr key={c.id}>
                  <td className="py-3.5 px-6 whitespace-nowrap">
                    <div className="flex items-center gap-2">
                      <p className="font-medium text-slate-900">{c.chitGroupName}</p>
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
                    <p className="text-xs text-slate-500 mt-0.5">Group: {c.chitStatus}</p>
                  </td>
                  <td className="py-3.5 px-4 text-right tabular-money font-medium text-slate-900 whitespace-nowrap">
                    {formatINR(c.chitAmount)}
                  </td>
                  <td className="py-3.5 px-4 text-right tabular-nums text-slate-700 whitespace-nowrap">
                    {c.durationMonths} months
                  </td>
                  <td className="py-3.5 px-4 tabular-nums font-medium text-slate-900 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1.5">
                      <span>{formatMembershipLabel(c.membershipNumber)}</span>
                      {c.isJoint && (
                        <span className="inline-flex items-center px-1.5 py-0.5 text-[11px] font-medium rounded bg-blue-50 text-blue-700 border border-blue-200">
                          Joint
                        </span>
                      )}
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-right tabular-money whitespace-nowrap">
                    {c.myMonthlyShare ? (
                      <>
                        <span className="font-medium text-slate-900">
                          {formatINR(c.myMonthlyShare)}
                        </span>
                        {c.isJoint && c.currentSlotMonthlyPay && (
                          <span className="block text-[11px] text-slate-500">
                            50% of {formatINR(c.currentSlotMonthlyPay)}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="py-3.5 px-4 text-slate-600 whitespace-nowrap">
                    {formatDate(c.joiningDate)}
                  </td>
                  <td className="py-3.5 px-4 text-slate-700 whitespace-nowrap">
                    {c.isJoint && c.jointCoMember ? (
                      <div>
                        <span className="font-medium">
                          Joint 50/50 with {c.jointCoMember.fullName}
                        </span>
                        <span className="block text-xs text-slate-500 tabular-nums">
                          {c.jointCoMember.phone}
                        </span>
                      </div>
                    ) : (
                      <span className="text-slate-600">Individual (100%)</span>
                    )}
                  </td>
                  <td className={`py-3.5 px-6 text-xs whitespace-nowrap ${getStatusTextClass(c.membershipStatus)}`}>
                    {c.membershipStatus}
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
