import { useEffect, useState, type FormEvent } from 'react';
import { apiPost } from '../services/api';
import type { AuctionItem, MembershipItem } from '../types';
import { formatINR, formatMembershipLabel, todayISO } from '../utils/formatters';
import { Modal } from './Modal';
import { NoticeBanner } from './UiStates';

interface FinalizeAuctionModalProps {
  open: boolean;
  onClose: () => void;
  onFinalized: () => void;
  auction: AuctionItem | null;
  eligibleMemberships: MembershipItem[];
}

export function FinalizeAuctionModal({
  open,
  onClose,
  onFinalized,
  auction,
  eligibleMemberships,
}: FinalizeAuctionModalProps) {
  const [winningMembershipId, setWinningMembershipId] = useState('');
  const [actualAuctionDate, setActualAuctionDate] = useState(todayISO());
  const [remarks, setRemarks] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !auction) return;
    setWinningMembershipId(eligibleMemberships[0]?.id ?? '');
    setActualAuctionDate(auction.scheduledDate || todayISO());
    setRemarks(auction.remarks || '');
    setError(null);
  }, [open, auction, eligibleMemberships]);

  if (!auction) return null;
  const p = auction.preview;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!winningMembershipId) {
      setError('Select the winning membership slot.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiPost(`/api/admin/auctions/${auction.id}/finalize`, {
        winningMembershipId,
        actualAuctionDate,
        remarks: remarks.trim(),
      });
      onFinalized();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to finalize auction.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Finalize Month ${auction.monthNumber} Auction`}
      subtitle={`${auction.chitGroupName} · Calculation based on ${auction.totalSlots} membership slots`}
      maxWidth="lg"
    >
      {p.isSpecialMonth && (
        <div className="mb-4">
          <NoticeBanner
            tone="info"
            message={
              p.specialMonthReason ||
              'Special month rule applied: Discount is ₹0 and Owner Commission is ₹0.'
            }
          />
        </div>
      )}

      <dl className="divide-y divide-slate-100 border border-slate-200 rounded-lg px-4 text-sm mb-5">
        <div className="py-2.5 flex justify-between gap-4">
          <dt className="text-slate-600">Chit Amount</dt>
          <dd className="tabular-money font-medium text-slate-900">{formatINR(auction.chitAmount)}</dd>
        </div>
        <div className="py-2.5 flex justify-between gap-4">
          <dt className="text-slate-600">Total Membership Slots (N) · Auction Month (M)</dt>
          <dd className="tabular-nums text-slate-900">
            {auction.totalSlots} slots · Month {auction.monthNumber} of {auction.durationMonths}
          </dd>
        </div>
        <div className="py-2.5 flex justify-between gap-4">
          <dt className="text-slate-600">Interest Amount (1.4% fixed)</dt>
          <dd className="tabular-money text-slate-900">{formatINR(p.interestAmount)}</dd>
        </div>
        <div className="py-2.5 flex justify-between gap-4">
          <dt className="text-slate-600">
            Discount {p.isSpecialMonth ? '(Special Month)' : `(× ${p.discountMultiplier})`}
          </dt>
          <dd className="tabular-money text-slate-900">{formatINR(p.discountAmount)}</dd>
        </div>
        <div className="py-2.5 flex justify-between gap-4">
          <dt className="text-slate-600">Amount After Discount</dt>
          <dd className="tabular-money font-medium text-slate-900">
            {formatINR(p.afterDiscountAmount)}
          </dd>
        </div>
        <div className="py-2.5 flex justify-between gap-4">
          <dt className="text-slate-600">Monthly Pay Per Slot</dt>
          <dd className="tabular-money font-semibold text-blue-700">
            {formatINR(p.monthlyPayPerSlot)}
          </dd>
        </div>
        <div className="py-2.5 flex justify-between gap-4">
          <dt className="text-slate-600">Owner Commission</dt>
          <dd className="tabular-money text-slate-900">{formatINR(p.ownerCommission)}</dd>
        </div>
        <div className="py-3 flex justify-between gap-4">
          <dt className="font-semibold text-slate-900">Winner Cash in Hand</dt>
          <dd className="tabular-money font-semibold text-emerald-700 text-base">
            {formatINR(p.cashInHand)}
          </dd>
        </div>
      </dl>

      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <NoticeBanner tone="error" message={error} onDismiss={() => setError(null)} />}

        {eligibleMemberships.length === 0 ? (
          <NoticeBanner
            tone="warning"
            message="No eligible membership slots are available to win this auction. Enroll at least one active membership that has not already won."
          />
        ) : (
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Winning Membership Slot
            </label>
            <select
              value={winningMembershipId}
              onChange={(e) => setWinningMembershipId(e.target.value)}
              required
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {eligibleMemberships.map((m) => (
                <option key={m.id} value={m.id}>
                  {formatMembershipLabel(m.membershipNumber)} —{' '}
                  {m.customers.map((c) => c.fullName).join(' & ')}
                  {m.isJoint ? ' (Joint)' : ''}
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Auction Date</label>
          <input
            type="date"
            value={actualAuctionDate}
            onChange={(e) => setActualAuctionDate(e.target.value)}
            required
            className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Remarks (Optional)</label>
          <input
            type="text"
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            placeholder="Auction meeting notes"
            className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>

        <p className="text-xs text-slate-500">
          Finalizing locks these calculated amounts permanently as a snapshot. Future edits to the
          chit group commission or schedule will not alter this record.
        </p>

        <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving || eligibleMemberships.length === 0}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
          >
            {saving ? 'Finalizing...' : 'Save & Finalize Auction'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
