import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Paperclip, X } from 'lucide-react';
import { ApiError, apiPost, uploadAdminFile } from '../services/api';
import type { PaymentMethod, WinnerPayoutSummaryRow } from '../types';
import { calculateMemberShare } from '../utils/chitCalculations';
import { formatINR, formatMembershipLabel, todayISO } from '../utils/formatters';
import { Modal } from './Modal';
import { NoticeBanner } from './UiStates';

interface PayoutRecordModalProps {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  payoutRow: WinnerPayoutSummaryRow | null;
}

const METHODS: PaymentMethod[] = ['Bank Transfer', 'Cash', 'UPI', 'Other'];

export function PayoutRecordModal({ open, onClose, onSaved, payoutRow }: PayoutRecordModalProps) {
  const [paidToCustomerId, setPaidToCustomerId] = useState('');
  const [amount, setAmount] = useState('');
  const [payoutDate, setPayoutDate] = useState(todayISO());
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('Bank Transfer');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [remarks, setRemarks] = useState('');
  const [proofFileId, setProofFileId] = useState<string | null>(null);
  const [proofFileName, setProofFileName] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [overpaymentWarning, setOverpaymentWarning] = useState<string | null>(null);
  const [confirmOverpayment, setConfirmOverpayment] = useState(false);

  useEffect(() => {
    if (!open || !payoutRow) return;
    setPaidToCustomerId(payoutRow.winnerCustomers[0]?.customerId ?? '');
    setAmount(Number(payoutRow.remainingBalance) > 0 ? payoutRow.remainingBalance : '');
    setPayoutDate(todayISO());
    setPaymentMethod('Bank Transfer');
    setReferenceNumber('');
    setRemarks('');
    setProofFileId(null);
    setProofFileName(null);
    setError(null);
    setOverpaymentWarning(null);
    setConfirmOverpayment(false);
  }, [open, payoutRow]);

  if (!payoutRow) return null;

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const uploaded = await uploadAdminFile(file, 'payout_proof', payoutRow.membershipId);
      setProofFileId(uploaded.id);
      setProofFileName(uploaded.fileName);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload payout proof.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!amount || Number(amount) <= 0) {
      setError('Enter a payout amount greater than zero.');
      return;
    }
    setSaving(true);
    try {
      await apiPost('/api/admin/payouts', {
        auctionId: payoutRow.auctionId,
        paidToCustomerId: paidToCustomerId || null,
        amount: amount.trim(),
        payoutDate,
        paymentMethod,
        referenceNumber: referenceNumber.trim(),
        remarks: remarks.trim(),
        proofFileId,
        confirmOverpayment,
      });
      onSaved();
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'OVERPAYMENT_WARNING') {
        setOverpaymentWarning(err.message);
        return;
      }
      setError(err instanceof Error ? err.message : 'Unable to record recipient payout.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Record Recipient Payout"
      subtitle={`${payoutRow.chitGroupName} · Month ${payoutRow.monthNumber} · ${formatMembershipLabel(payoutRow.membershipNumber)} (${payoutRow.winnerNames})`}
      maxWidth="lg"
    >
      <div className="grid grid-cols-3 gap-4 pb-5 mb-5 border-b border-slate-200 text-sm">
        <div>
          <p className="text-xs text-slate-500">Calculated Cash in Hand</p>
          <p className="tabular-money font-semibold text-slate-900 mt-0.5">
            {formatINR(payoutRow.cashInHand)}
          </p>
          {(payoutRow.isJoint || payoutRow.winnerCustomers.length === 2) && (
            <p className="text-[11px] text-blue-700 tabular-money mt-0.5">
              50% split:{' '}
              {formatINR(
                payoutRow.perMemberCashInHand ?? calculateMemberShare(payoutRow.cashInHand, true),
              )}{' '}
              each
            </p>
          )}
        </div>
        <div>
          <p className="text-xs text-slate-500">Total Paid</p>
          <p className="tabular-money font-semibold text-emerald-700 mt-0.5">
            {formatINR(payoutRow.totalPaid)}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Remaining Payout</p>
          <p className="tabular-money font-semibold text-slate-900 mt-0.5">
            {formatINR(payoutRow.remainingBalance)}
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <NoticeBanner tone="error" message={error} onDismiss={() => setError(null)} />}

        {payoutRow.winnerCustomers.length > 0 && (
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Paid To {payoutRow.winnerCustomers.length === 2 ? '(Joint Recipients)' : ''}
            </label>
            <select
              value={paidToCustomerId}
              onChange={(e) => setPaidToCustomerId(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {payoutRow.winnerCustomers.map((c) => (
                <option key={c.customerId} value={c.customerId}>
                  {c.fullName} ({c.phone})
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-medium text-slate-700">Actual Payout Amount (₹)</label>
              {(payoutRow.isJoint || payoutRow.winnerCustomers.length === 2) && (
                <button
                  type="button"
                  onClick={() => {
                    const half =
                      payoutRow.perMemberCashInHand ??
                      calculateMemberShare(payoutRow.cashInHand, true);
                    setAmount(half);
                    setOverpaymentWarning(null);
                    setConfirmOverpayment(false);
                  }}
                  className="text-[11px] font-medium text-blue-700 hover:underline cursor-pointer"
                >
                  Use 50% share
                </button>
              )}
            </div>
            <input
              type="number"
              step="0.01"
              min="0.01"
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value);
                setOverpaymentWarning(null);
                setConfirmOverpayment(false);
              }}
              required
              placeholder="Supports partial disbursements"
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg tabular-money"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Payout Date</label>
            <input
              type="date"
              value={payoutDate}
              onChange={(e) => setPayoutDate(e.target.value)}
              required
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Payment Method</label>
            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {METHODS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Reference / Cheque No. (Optional)
            </label>
            <input
              type="text"
              value={referenceNumber}
              onChange={(e) => setReferenceNumber(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Remarks (Optional)</label>
          <input
            type="text"
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            placeholder="Notes regarding disbursement"
            className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">
            Payout Proof / Receipt (JPG, PNG, WebP, or PDF · max 5 MB)
          </label>
          {proofFileName ? (
            <div className="flex items-center justify-between gap-3 px-3.5 py-2 border border-slate-200 rounded-lg bg-slate-50 text-sm">
              <span className="inline-flex items-center gap-2 text-slate-700 truncate">
                <Paperclip className="w-4 h-4 shrink-0 text-slate-500" />
                <span className="truncate">{proofFileName}</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setProofFileId(null);
                  setProofFileName(null);
                }}
                className="text-slate-400 hover:text-red-600 cursor-pointer"
                aria-label="Remove attachment"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              onChange={handleFileChange}
              disabled={uploading}
              className="block w-full text-sm text-slate-600 file:mr-3 file:py-2 file:px-3.5 file:rounded-lg file:border file:border-slate-300 file:text-xs file:font-medium file:bg-white file:text-slate-700 hover:file:bg-slate-50 cursor-pointer"
            />
          )}
          {uploading && <p className="text-xs text-slate-500 mt-1">Uploading proof...</p>}
        </div>

        {overpaymentWarning && (
          <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 space-y-2.5">
            <p className="text-sm text-amber-900">{overpaymentWarning}</p>
            <label className="flex items-center gap-2 text-xs font-medium text-amber-950 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmOverpayment}
                onChange={(e) => setConfirmOverpayment(e.target.checked)}
              />
              Confirm payout exceeding calculated Cash in Hand
            </label>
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
            disabled={saving || uploading}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
          >
            {saving ? 'Recording...' : 'Save Payout'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
