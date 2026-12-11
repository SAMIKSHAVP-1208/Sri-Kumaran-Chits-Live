import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import Decimal from 'decimal.js';
import { ArrowRight, Plus } from 'lucide-react';
import { EmptyState, NoticeBanner, TableSkeleton } from '../../components/UiStates';
import { apiGet } from '../../services/api';
import {
  formatDate,
  formatINR,
  formatMembershipLabel,
  getStatusTextClass,
} from '../../utils/formatters';

interface DashboardResponse {
  summary: {
    activeChits: number;
    upcomingChits: number;
    totalMembers: number;
    totalActiveSlots: number;
    todaysCollections: string;
    pendingCollections: string;
    upcomingAuctions: number;
    pendingApprovals: number;
  };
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
  }>;
  upcomingAuctions: Array<{
    id: string;
    chitGroupId: string;
    chitGroupName: string;
    monthNumber: number;
    durationMonths: number;
    scheduledDate: string;
    isSpecialMonth: boolean;
    monthlyPayPerSlot: string;
    cashInHand: string;
  }>;
  recentMembers: Array<{
    id: string;
    fullName: string;
    phone: string;
    isActive: boolean;
    membershipCount: number;
    createdAt: string;
  }>;
  chitSummaries: Array<{
    id: string;
    name: string;
    chitAmount: string;
    durationMonths: number;
    totalSlots: number;
    filledSlots: number;
    individualCustomerCount: number;
    finalizedAuctions: number;
    status: string;
    totalExpected: string;
    totalCollected: string;
  }>;
  monthlyCollections: Array<{
    monthKey: string;
    label: string;
    amount: string;
  }>;
}

export function AdminDashboardPage() {
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiGet<DashboardResponse>('/api/admin/dashboard')
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load dashboard.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="bg-white border border-slate-200 rounded-xl p-5 h-24 animate-pulse" />
          ))}
        </div>
        <div className="bg-white border border-slate-200 rounded-xl">
          <TableSkeleton rows={5} cols={4} />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return <NoticeBanner tone="error" message={error ?? 'Dashboard data could not be loaded.'} />;
  }

  const { summary } = data;
  const maxMonthly = data.monthlyCollections.reduce(
    (max, item) => {
      const val = new Decimal(item.amount);
      return val.gt(max) ? val : max;
    },
    new Decimal(0),
  );

  const metrics = [
    { label: 'Active Chits', value: String(summary.activeChits), link: '/admin/chit-groups' },
    { label: 'Upcoming Chits', value: String(summary.upcomingChits), link: '/admin/chit-groups' },
    {
      label: 'Total Members',
      value: String(summary.totalMembers),
      sub: `${summary.totalActiveSlots} active slot${summary.totalActiveSlots === 1 ? '' : 's'}`,
      link: '/admin/members',
    },
    {
      label: "Today's Collections",
      value: formatINR(summary.todaysCollections),
      money: true,
      link: '/admin/collections',
    },
    {
      label: 'Pending Collections',
      value: formatINR(summary.pendingCollections),
      money: true,
      link: '/admin/collections',
    },
    {
      label: 'Upcoming Auctions',
      value: String(summary.upcomingAuctions),
      link: '/admin/auctions',
    },
  ];

  return (
    <div className="space-y-6">
      {summary.pendingApprovals > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-amber-900">
            {summary.pendingApprovals} customer portal registration
            {summary.pendingApprovals === 1 ? ' is' : 's are'} waiting for verification and linking.
          </p>
          <Link
            to="/admin/members?tab=approvals"
            className="text-sm font-medium text-blue-700 hover:text-blue-800 inline-flex items-center gap-1 whitespace-nowrap"
          >
            Review requests
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      )}

      {/* 6 Summary KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
        {metrics.map((m) => (
          <Link
            key={m.label}
            to={m.link}
            className="bg-white border border-slate-200 rounded-xl p-5 hover:border-slate-300 transition-colors block"
          >
            <p className="text-xs font-medium text-slate-500 truncate">{m.label}</p>
            <p
              className={`mt-2 text-2xl font-semibold text-slate-900 tracking-tight truncate ${
                m.money ? 'tabular-money text-xl' : 'tabular-nums'
              }`}
            >
              {m.value}
            </p>
            {m.sub && <p className="text-xs text-slate-500 mt-1 truncate">{m.sub}</p>}
          </Link>
        ))}
      </div>

      {/* Chit Group Summary & Monthly Collection Overview */}
      <div className="grid lg:grid-cols-12 gap-6">
        <section className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <h2 className="text-sm font-semibold text-slate-900">Chit Group Summary</h2>
            <Link
              to="/admin/chit-groups"
              className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
            >
              View all
            </Link>
          </div>
          {data.chitSummaries.length === 0 ? (
            <EmptyState
              title="No chit groups created yet"
              description="Create your first chit group to generate its monthly auction schedule and begin enrolling members."
              action={
                <Link
                  to="/admin/chit-groups"
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                >
                  <Plus className="w-4 h-4" />
                  Create Chit Group
                </Link>
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                    <th className="py-3 px-6">Chit Name</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                    <th className="py-3 px-4 text-right">Slots</th>
                    <th className="py-3 px-4 text-right">Auctions</th>
                    <th className="py-3 px-4 text-right">Collected</th>
                    <th className="py-3 px-6">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.chitSummaries.map((g) => (
                    <tr key={g.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-6 font-medium text-slate-900 whitespace-nowrap">
                        <Link
                          to={`/admin/chit-groups/${g.id}`}
                          className="hover:text-blue-700 hover:underline underline-offset-2"
                        >
                          {g.name}
                        </Link>
                      </td>
                      <td className="py-3 px-4 text-right tabular-money text-slate-700 whitespace-nowrap">
                        {formatINR(g.chitAmount)}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums text-slate-700 whitespace-nowrap">
                        {g.filledSlots}/{g.totalSlots}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums text-slate-700 whitespace-nowrap">
                        {g.finalizedAuctions}/{g.durationMonths}
                      </td>
                      <td className="py-3 px-4 text-right tabular-money text-slate-900 whitespace-nowrap">
                        {formatINR(g.totalCollected)}
                      </td>
                      <td className={`py-3 px-6 whitespace-nowrap text-xs ${getStatusTextClass(g.status)}`}>
                        {g.status}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="lg:col-span-4 bg-white border border-slate-200 rounded-xl flex flex-col">
          <div className="px-6 py-4 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">Monthly Collection Overview</h2>
            <p className="text-xs text-slate-500 mt-0.5">Last 6 months recorded receipts</p>
          </div>
          <div className="p-6 flex-1 flex flex-col justify-center">
            {maxMonthly.eq(0) ? (
              <p className="text-sm text-slate-500 text-center py-8">
                No manual payment receipts recorded in the last 6 months.
              </p>
            ) : (
              <div className="space-y-4">
                {data.monthlyCollections.map((item) => {
                  const pct = maxMonthly.gt(0)
                    ? Math.round(new Decimal(item.amount).div(maxMonthly).times(100).toNumber())
                    : 0;
                  return (
                    <div key={item.monthKey} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-700">{item.label}</span>
                        <span className="tabular-money text-slate-900">{formatINR(item.amount)}</span>
                      </div>
                      <svg
                        className="w-full h-2 rounded-full overflow-hidden"
                        role="progressbar"
                        aria-valuenow={pct}
                        aria-valuemin={0}
                        aria-valuemax={100}
                      >
                        <rect width="100%" height="100%" fill="#F1F5F9" />
                        <rect width={`${pct}%`} height="100%" fill="#1D4ED8" />
                      </svg>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Upcoming Auctions & Recently Added Members */}
      <div className="grid lg:grid-cols-12 gap-6">
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <h2 className="text-sm font-semibold text-slate-900">Upcoming Auction Schedule</h2>
            <Link
              to="/admin/auctions"
              className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
            >
              Manage auctions
            </Link>
          </div>
          {data.upcomingAuctions.length === 0 ? (
            <EmptyState
              title="No upcoming auctions"
              description="Scheduled monthly auctions will appear automatically once a chit group is created."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                    <th className="py-3 px-6">Chit Name</th>
                    <th className="py-3 px-4">Month</th>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-6 text-right">Est. Monthly Pay</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.upcomingAuctions.map((a) => (
                    <tr key={a.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-6 font-medium text-slate-900 whitespace-nowrap">
                        <Link
                          to={`/admin/chit-groups/${a.chitGroupId}`}
                          className="hover:text-blue-700"
                        >
                          {a.chitGroupName}
                        </Link>
                      </td>
                      <td className="py-3 px-4 text-slate-700 whitespace-nowrap tabular-nums">
                        Month {a.monthNumber}
                        {a.isSpecialMonth && (
                          <span className="text-xs text-gold-600 ml-1.5">· Special</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                        {formatDate(a.scheduledDate)}
                      </td>
                      <td className="py-3 px-6 text-right tabular-money text-slate-900 whitespace-nowrap">
                        {formatINR(a.monthlyPayPerSlot)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <h2 className="text-sm font-semibold text-slate-900">Recently Added Members</h2>
            <Link
              to="/admin/members"
              className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
            >
              View directory
            </Link>
          </div>
          {data.recentMembers.length === 0 ? (
            <EmptyState
              title="No members added yet"
              description="Add customer profiles to the central directory and enroll them in individual or joint slots."
            />
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.recentMembers.map((m) => (
                <li key={m.id} className="px-6 py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 truncate">{m.fullName}</p>
                    <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      {m.phone} · {m.membershipCount} chit{m.membershipCount === 1 ? '' : 's'}
                    </p>
                  </div>
                  <span className={`text-xs whitespace-nowrap ${m.isActive ? 'text-emerald-700 font-medium' : 'text-slate-500'}`}>
                    {m.isActive ? 'Active' : 'Inactive'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Recent Payment Records */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <h2 className="text-sm font-semibold text-slate-900">Recent Payment Records</h2>
          <Link
            to="/admin/collections"
            className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
          >
            Open collections
          </Link>
        </div>
        {data.recentPayments.length === 0 ? (
          <EmptyState
            title="No payment records yet"
            description="Manually recorded payments received via Cash, UPI, or Bank Transfer will appear here."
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
                  <th className="py-3 px-6 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.recentPayments.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-6 text-slate-600 whitespace-nowrap">
                      {formatDate(p.paymentDate)}
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-900 whitespace-nowrap">
                      {p.chitGroupName}
                    </td>
                    <td className="py-3 px-4 text-slate-600 whitespace-nowrap tabular-nums">
                      {formatMembershipLabel(p.membershipNumber)} · Month {p.monthNumber}
                    </td>
                    <td className="py-3 px-4 text-slate-800 whitespace-nowrap">
                      {p.paidByCustomerName}
                    </td>
                    <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                      {p.paymentMethod}
                      {p.referenceNumber ? ` · ${p.referenceNumber}` : ''}
                    </td>
                    <td className="py-3 px-6 text-right tabular-money font-medium text-slate-900 whitespace-nowrap">
                      {formatINR(p.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
