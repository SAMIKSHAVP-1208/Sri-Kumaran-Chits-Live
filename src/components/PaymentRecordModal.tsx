import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Paperclip, X } from 'lucide-react';
import { ApiError, apiPost, apiPut, uploadAdminFile } from '../services/api';
import type { MembershipCollectionRow, PaymentEntry, PaymentMethod } from '../types';
import { calculateMemberShare } from '../utils/chitCalculations';
import { formatINR, formatMembershipLabel, todayISO } from '../utils/formatters';
import { Modal } from './Modal';
import { NoticeBanner } from './UiStates';

interface PaymentRecordModalProps {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  chitGroupId: string;
  chitGroupName: string;
  auctionId: string;
  monthNumber: number;
  row: MembershipCollectionRow | null;
  editingEntry?: PaymentEntry | null;
}

const METHODS: PaymentMethod[] = ['Cash', 'UPI', 'Bank Transfer', 'Other'];

export function PaymentRecordModal({
  open,
  onClose,
  onSaved,
  chitGroupId,
  chitGroupName,
  auctionId,
  monthNumber,
  row,
  editingEntry = null,
}: PaymentRecordModalProps) {
  const [paidByCustomerId, setPaidByCustomerId] = useState('');
  const [amount, setAmount] = useState('');
  const [paymentDate, setPaymentDate] = useState(todayISO());
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('Cash');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [remarks, setRemarks] = useState('');
  const [receiptFileId, setReceiptFileId] = useState<string | null>(null);
  const [receiptFileName, setReceiptFileName] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);
  const [confirmDuplicate, setConfirmDuplicate] = useState(false);

  const [overpaymentWarning, setOverpaymentWarning] = useState<{
    message: string;
    excessAmount: string;
  } | null>(null);
  const [confirmOverpayment, setConfirmOverpayment] = useState(false);
  const [excessHandling, setExcessHandling] = useState('');

  useEffect(() => {
    if (!open || !row) return;
    setError(null);
    setDuplicateWarning(null);
    setConfirmDuplicate(false);
    setOverpaymentWarning(null);
    setConfirmOverpayment(false);

    if (editingEntry) {
      setPaidByCustomerId(editingEntry.paidByCustomerId);
      setAmount(editingEntry.amount);
      setPaymentDate(editingEntry.paymentDate);
      setPaymentMethod(editingEntry.paymentMethod);
      setReferenceNumber(editingEntry.referenceNumber);
      setRemarks(editingEntry.remarks);
      setReceiptFileId(editingEntry.receiptFileId);
      setReceiptFileName(editingEntry.receiptFileName);
      setExcessHandling(editingEntry.excessHandling);
    } else {
      setPaidByCustomerId(row.customers[0]?.customerId ?? '');
      setAmount(Number(row.remainingBalance) > 0 ? row.remainingBalance : '');
      setPaymentDate(todayISO());
      setPaymentMethod('Cash');
      setReferenceNumber('');
      setRemarks('');
      setReceiptFileId(null);
      setReceiptFileName(null);
      setExcessHandling('');
    }
  }, [open, row, editingEntry]);

  if (!row) return null;

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const uploaded = await uploadAdminFile(file, 'payment_receipt', row.membershipId);
      setReceiptFileId(uploaded.id);
      setReceiptFileName(uploaded.fileName);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload receipt.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!paidByCustomerId) {
      setError('Select the customer who made this payment.');
      return;
    }
    if (!amount || Number(amount) <= 0) {
      setError('Enter a valid amount greater than zero.');
      return;
    }
    if (overpaymentWarning && (!confirmOverpayment || !excessHandling.trim())) {
      setError('Confirm the overpayment and note how the excess amount will be handled.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        chitGroupId,
        auctionId,
        membershipId: row.membershipId,
        paidByCustomerId,
        amount: amount.trim(),
        paymentDate,
        paymentMethod,
        referenceNumber: referenceNumber.trim(),
        remarks: remarks.trim(),
        receiptFileId,
        confirmDuplicate,
        confirmOverpayment,
        excessHandling: excessHandling.trim(),
      };

      if (editingEntry) {
        await apiPut(`/api/admin/payments/${editingEntry.id}`, payload);
      } else {
        await apiPost('/api/admin/payments', payload);
      }
      onSaved();
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'DUPLICATE_WARNING') {
          setDuplicateWarning(err.message);
          return;
        }
        if (err.code === 'OVERPAYMENT_WARNING') {
          setOverpaymentWarning({
            message: err.message,
            excessAmount: String(err.data?.excessAmount ?? '0'),
          });
          return;
        }
      }
      setError(err instanceof Error ? err.message : 'Unable to save payment record.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editingEntry ? 'Edit Payment Record' : 'Record Manual Payment'}
      subtitle={`${chitGroupName} · Month ${monthNumber} · ${formatMembershipLabel(row.membershipNumber)}`}
      maxWidth="lg"
    >
      <div className="grid grid-cols-3 gap-4 pb-5 mb-5 border-b border-slate-200 text-sm">
        <div>
          <p className="text-xs text-slate-500">Expected Amount</p>
          <p className="tabular-money font-semibold text-slate-900 mt-0.5">
            {formatINR(row.expectedAmount)}
          </p>
          {row.isJoint && (
            <p className="text-[11px] text-blue-700 tabular-money mt-0.5">
              50% split:{' '}
              {formatINR(
                row.perMemberExpectedAmount ?? calculateMemberShare(row.expectedAmount, true),
              )}{' '}
              each
            </p>
          )}
        </div>
        <div>
          <p className="text-xs text-slate-500">Total Paid</p>
          <p className="tabular-money font-semibold text-emerald-700 mt-0.5">
            {formatINR(row.totalPaid)}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Remaining Balance</p>
          <p className="tabular-money font-semibold text-slate-900 mt-0.5">
            {formatINR(row.remainingBalance)}
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <NoticeBanner tone="error" message={error} onDismiss={() => setError(null)} />}

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">
            Paid By {row.isJoint ? '(Select Joint Co-Member)' : ''}
          </label>
          <select
            value={paidByCustomerId}
            onChange={(e) => setPaidByCustomerId(e.target.value)}
            required
            className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:border-blue-700"
          >
            {row.customers.map((c) => (
              <option key={c.customerId} value={c.customerId}>
                {c.fullName} ({c.phone}){!c.isActive ? ' — Inactive' : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-medium text-slate-700">Amount Received (₹)</label>
              {row.isJoint && !editingEntry && (
                <button
                  type="button"
                  onClick={() => {
                    const half =
                      row.perMemberExpectedAmount ??
                      calculateMemberShare(row.expectedAmount, true);
                    setAmount(half);
                    setDuplicateWarning(null);
                    setConfirmDuplicate(false);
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
                setDuplicateWarning(null);
                setConfirmDuplicate(false);
                setOverpaymentWarning(null);
                setConfirmOverpayment(false);
              }}
              required
              placeholder="Supports partial amounts"
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg tabular-money focus:border-blue-700"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Payment Date</label>
            <input
              type="date"
              value={paymentDate}
              onChange={(e) => {
                setPaymentDate(e.target.value);
                setDuplicateWarning(null);
                setConfirmDuplicate(false);
              }}
              required
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:border-blue-700"
            />
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Payment Method</label>
            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:border-blue-700"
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
              Reference / Transaction No. (Optional)
            </label>
            <input
              type="text"
              value={referenceNumber}
              onChange={(e) => setReferenceNumber(e.target.value)}
              placeholder="UTR, cheque, or voucher no."
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:border-blue-700"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">
            Remarks (Optional)
          </label>
          <input
            type="text"
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            placeholder="e.g., First partial installment received in cash"
            className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:border-blue-700"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">
            Receipt / Payment Proof (JPG, PNG, WebP, or PDF · max 5 MB)
          </label>
          {receiptFileName ? (
            <div className="flex items-center justify-between gap-3 px-3.5 py-2 border border-slate-200 rounded-lg bg-slate-50 text-sm">
              <span className="inline-flex items-center gap-2 text-slate-700 truncate">
                <Paperclip className="w-4 h-4 shrink-0 text-slate-500" />
                <span className="truncate">{receiptFileName}</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setReceiptFileId(null);
                  setReceiptFileName(null);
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
          {uploading && <p className="text-xs text-slate-500 mt-1">Uploading file...</p>}
        </div>

        {duplicateWarning && (
          <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 space-y-2.5">
            <p className="text-sm text-amber-900">{duplicateWarning}</p>
            <label className="flex items-center gap-2 text-xs font-medium text-amber-950 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmDuplicate}
                onChange={(e) => setConfirmDuplicate(e.target.checked)}
                className="rounded border-amber-400"
              />
              Confirm this is a separate payment entry and not a duplicate
            </label>
          </div>
        )}

        {overpaymentWarning && (
          <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 space-y-3">
            <p className="text-sm text-amber-900">{overpaymentWarning.message}</p>
            <label className="flex items-center gap-2 text-xs font-medium text-amber-950 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmOverpayment}
                onChange={(e) => setConfirmOverpayment(e.target.checked)}
                className="rounded border-amber-400"
              />
              Approve excess amount of {formatINR(overpaymentWarning.excessAmount)}
            </label>
            <div>
              <label className="block text-xs font-medium text-amber-950 mb-1">
                Excess Handling Note
              </label>
              <input
                type="text"
                value={excessHandling}
                onChange={(e) => setExcessHandling(e.target.value)}
                placeholder="e.g., To be refunded in cash or adjusted toward next month manually"
                required
                className="w-full px-3 py-1.5 text-sm bg-white border border-amber-300 rounded-lg"
              />
            </div>
          </div>
        )}

        <p className="text-xs text-slate-500">
          {editingEntry
            ? 'Edits are recorded in the audit log.'
            : 'Every manual entry is saved separately so full partial-payment history is preserved.'}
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
            disabled={saving || uploading}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
          >
            {saving
              ? 'Saving...'
              : editingEntry
                ? 'Save Changes'
                : 'Save Payment Record'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
