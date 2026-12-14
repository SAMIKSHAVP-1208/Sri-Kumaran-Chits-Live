import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { apiPatch } from '../services/api';
import type { AuctionItem, MembershipItem } from '../types';
import { formatMembershipLabel } from '../utils/formatters';
import { Modal } from './Modal';
import { NoticeBanner } from './UiStates';

interface ReassignRecipientModalProps {
  open: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
  auction: AuctionItem | null;
  memberships: MembershipItem[];
}

export function ReassignRecipientModal({
  open,
  onClose,
  onSaved,
  auction,
  memberships,
}: ReassignRecipientModalProps) {
  const [selectedMembershipId, setSelectedMembershipId] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeSlots = useMemo(
    () =>
      memberships
        .filter((m) => m.status !== 'Withdrawn' && m.customers.length > 0)
        .sort((a, b) => a.membershipNumber - b.membershipNumber),
    [memberships],
  );

  const matchingSlot = useMemo(
    () =>
      auction ? (activeSlots.find((m) => m.membershipNumber === auction.monthNumber) ?? null) : null,
    [activeSlots, auction],
  );

  useEffect(() => {
    if (!open || !auction) return;
    setError(null);
    if (auction.winningMembershipId) {
      setSelectedMembershipId(auction.winningMembershipId);
    } else if (auction.status === 'Scheduled') {
      // Auto-aligned matching slot or "" (auto-align mode)
      setSelectedMembershipId('');
    } else {
      setSelectedMembershipId(activeSlots[0]?.id ?? '');
    }
  }, [open, auction, activeSlots]);

  if (!auction) return null;

  const isScheduled = auction.status === 'Scheduled';
  const currentRecipient = auction.recipientSummary;
  const currentLabel = currentRecipient?.names
    ? `${formatMembershipLabel(currentRecipient.slotNumber)} · ${currentRecipient.names}${currentRecipient.isJoint ? ' (Joint 50/50)' : ''}`
    : `Unassigned (${formatMembershipLabel(auction.monthNumber)})`;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!isScheduled && !selectedMembershipId) {
      setError('Select a valid enrolled slot for this finalized payout.');
      return;
    }

    setSaving(true);
    try {
      const res = await apiPatch<{ ok: boolean; message: string }>(
        `/api/admin/auctions/${auction.id}/recipient`,
        {
          membershipId: selectedMembershipId ? selectedMembershipId : null,
        },
      );
      onSaved(res.message);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update payout recipient.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Edit Month ${auction.monthNumber} Payout Recipient`}
      subtitle={`${auction.chitGroupName} · ${auction.status} · Current: ${currentLabel}`}
      maxWidth="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <NoticeBanner tone="error" message={error} onDismiss={() => setError(null)} />}

        {!isScheduled && (
          <NoticeBanner
            tone="info"
            message="Reassigning a finalized month updates the schedule recipient, Recipient Payouts ledger, and member payout status automatically."
          />
        )}

        {activeSlots.length === 0 ? (
          <NoticeBanner
            tone="warning"
            message="No enrolled active slots found in this chit group yet. Enroll members first to assign a payout recipient."
          />
        ) : (
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Select Payout Recipient Slot
            </label>
            <select
              value={selectedMembershipId}
              onChange={(e) => setSelectedMembershipId(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900"
            >
              {isScheduled && (
                <option value="">
                  Auto-align to {formatMembershipLabel(auction.monthNumber)}
                  {matchingSlot
                    ? ` (${matchingSlot.customers.map((c) => c.fullName).join(' & ')}${matchingSlot.isJoint ? ' · Joint 50/50' : ''})`
                    : ' (Currently unassigned)'}
                </option>
              )}
              {activeSlots.map((m) => {
                const names = m.customers.map((c) => c.fullName).join(' & ');
                const wonOtherMonth =
                  m.hasWon &&
                  m.wonMonthNumber !== null &&
                  m.wonMonthNumber !== auction.monthNumber;
                const isDefaultSlot = m.membershipNumber === auction.monthNumber;
                return (
                  <option key={m.id} value={m.id} disabled={wonOtherMonth}>
                    {formatMembershipLabel(m.membershipNumber)} — {names}
                    {m.isJoint ? ' (Joint 50/50)' : ''}
                    {isDefaultSlot ? ` · Default Month ${auction.monthNumber}` : ''}
                    {wonOtherMonth ? ` · Already received Month ${m.wonMonthNumber}` : ''}
                  </option>
                );
              })}
            </select>
            <p className="text-[11px] text-slate-500 mt-1.5">
              {isScheduled
                ? `By default, Month ${auction.monthNumber} automatically displays ${formatMembershipLabel(auction.monthNumber)}. Pick any eligible slot above to reassign.`
                : 'Slots that have already received a finalized payout in another month are locked to prevent duplicate payouts.'}
            </p>
          </div>
        )}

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
            disabled={saving || activeSlots.length === 0}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
          >
            {saving ? 'Saving...' : 'Save Recipient'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
