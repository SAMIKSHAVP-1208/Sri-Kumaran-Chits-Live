import { useEffect, useState } from 'react';
import { Modal } from '../../components/Modal';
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
  const [selectedChit, setSelectedChit] = useState<CustomerChit | null>(null);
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
                      <button
                        type="button"
                        onClick={() => setSelectedChit(c)}
                        className="font-medium text-blue-700 hover:text-blue-800 hover:underline underline-offset-2 text-left cursor-pointer"
                      >
                        {c.chitGroupName}
                      </button>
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

      <Modal
        open={Boolean(selectedChit)}
        onClose={() => setSelectedChit(null)}
        title="Chit Group Details"
        subtitle="Group summary"
        maxWidth="md"
      >
        {selectedChit && (
          <div className="space-y-5">
            <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-200">
              <div>
                <p className="text-xs font-medium text-slate-500">Chit Name</p>
                <p className="text-base font-semibold text-slate-900 mt-0.5">
                  {selectedChit.chitGroupName}
                </p>
              </div>
              <span
                className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded border shrink-0 ${
                  selectedChit.chitType === 'fixed'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-blue-50 text-blue-700 border-blue-200'
                }`}
              >
                {selectedChit.chitType === 'fixed' ? 'Fixed' : 'Auction'}
              </span>
            </div>

            <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm">
              <div>
                <dt className="text-xs text-slate-500">Total Chit Amount</dt>
                <dd className="mt-0.5 font-semibold text-slate-900 tabular-money">
                  {formatINR(selectedChit.chitAmount)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Duration</dt>
                <dd className="mt-0.5 font-medium text-slate-900 tabular-nums">
                  {selectedChit.durationMonths} months
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Start Date</dt>
                <dd className="mt-0.5 font-medium text-slate-900">
                  {formatDate(selectedChit.startDate)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Group Status</dt>
                <dd className={`mt-0.5 ${getStatusTextClass(selectedChit.chitStatus)}`}>
                  {selectedChit.chitStatus}
                </dd>
              </div>
            </dl>

            <div className="flex justify-end pt-4 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setSelectedChit(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
