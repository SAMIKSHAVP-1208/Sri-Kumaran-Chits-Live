import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { CheckCircle2, FileUp, Loader2, RotateCcw, Sparkles, Trophy } from 'lucide-react';
import { apiPost, parseAuctionProof } from '../services/api';
import type {
  AuctionItem,
  ExtractedBidItem,
  MembershipItem,
  ParsedAuctionProofResult,
} from '../types';
import { calculateAuction, calculateMemberShare } from '../utils/chitCalculations';
import { formatINR, formatMembershipLabel, todayISO } from '../utils/formatters';
import { Modal } from './Modal';
import { NoticeBanner } from './UiStates';

interface FinalizeAuctionModalProps {
  open: boolean;
  onClose: () => void;
  onFinalized: () => void;
  auction: AuctionItem | null;
  eligibleMemberships: MembershipItem[];
  initialProofFile?: File | null;
}

export function FinalizeAuctionModal({
  open,
  onClose,
  onFinalized,
  auction,
  eligibleMemberships,
  initialProofFile,
}: FinalizeAuctionModalProps) {
  const [winningMembershipId, setWinningMembershipId] = useState('');
  const [actualAuctionDate, setActualAuctionDate] = useState(todayISO());
  const [winningBidAmount, setWinningBidAmount] = useState('');
  const [remarks, setRemarks] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [parsingProof, setParsingProof] = useState(false);
  const [proofFileName, setProofFileName] = useState<string | null>(null);
  const [proofResult, setProofResult] = useState<ParsedAuctionProofResult | null>(null);
  const [selectedBidIdx, setSelectedBidIdx] = useState<number>(-1);
  const [proofNotice, setProofNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastAutoParsedRef = useRef<File | null>(null);

  const isFixed = auction?.chitType === 'fixed';

  const applySelectedBid = useCallback(
    (result: ParsedAuctionProofResult, idx: number, fileName: string | null) => {
      setSelectedBidIdx(idx);
      const chosen = result.bids[idx];
      if (!chosen) return;
      const chitAmt = Number(auction?.chitAmount ?? 0);
      if (chosen.discountAmount >= 0 && chosen.discountAmount < chitAmt) {
        setWinningBidAmount(String(chosen.discountAmount));
      }
      if (
        chosen.matchedMembershipId &&
        eligibleMemberships.some((m) => m.id === chosen.matchedMembershipId)
      ) {
        setWinningMembershipId(chosen.matchedMembershipId);
      }
      const fmt = (v: number) => `₹${v.toLocaleString('en-IN')}`;
      const summary =
        `WhatsApp bids${fileName ? ` (${fileName})` : ''}: ` +
        result.bids
          .map((b, i) => {
            const slotTag = b.matchedSlotNumber
              ? ` [Slot #${String(b.matchedSlotNumber).padStart(2, '0')}]`
              : '';
            const winTag = i === idx ? ' ★WIN' : '';
            const amtTag =
              result.bidMode === 'payout'
                ? `${fmt(b.rawAmount)} (disc ${fmt(b.discountAmount)})`
                : fmt(b.discountAmount);
            return `${b.participantName}${slotTag}: ${amtTag}${winTag}`;
          })
          .join(' | ');
      setRemarks(summary);
    },
    [auction?.chitAmount, eligibleMemberships],
  );

  const handleProofFile = useCallback(
    async (file: File, targetAuction: AuctionItem) => {
      if (targetAuction.chitType === 'fixed') return;
      setParsingProof(true);
      setError(null);
      setProofNotice(null);
      setProofFileName(file.name);
      try {
        const parsed = await parseAuctionProof(targetAuction.id, file);
        setProofResult(parsed);
        setSelectedBidIdx(parsed.winningBidIndex);
        if (parsed.bids.length === 0) {
          setProofNotice(
            parsed.notes ||
              'No auction bids were detected in that file. Try a clearer screenshot, PDF, or text export.',
          );
          return;
        }
        if (parsed.suggestedWinningBidAmount !== null) {
          setWinningBidAmount(String(Number(parsed.suggestedWinningBidAmount)));
        }
        if (
          parsed.suggestedWinningMembershipId &&
          eligibleMemberships.some((m) => m.id === parsed.suggestedWinningMembershipId)
        ) {
          setWinningMembershipId(parsed.suggestedWinningMembershipId);
        }
        if (parsed.allBidsSummary) {
          setRemarks(parsed.allBidsSummary);
        }
        const winBid = parsed.bids[parsed.winningBidIndex];
        if (winBid && (!winBid.matchedMembershipId || winBid.alreadyWon)) {
          setProofNotice(
            winBid.alreadyWon
              ? `Winning bidder "${winBid.participantName}" matched Slot #${String(winBid.matchedSlotNumber ?? 0).padStart(2, '0')}, which already won an earlier month. Review and select the eligible slot below.`
              : `Extracted ${parsed.bids.length} bid(s). Winning bidder "${winBid.participantName}" could not be matched automatically—select their slot below before saving.`,
          );
        }
      } catch (err) {
        setProofResult(null);
        setError(err instanceof Error ? err.message : 'Unable to parse uploaded WhatsApp proof.');
      } finally {
        setParsingProof(false);
        if (fileInputRef.current) {
          fileInputRef.current.value = '';
        }
      }
    },
    [eligibleMemberships],
  );

  useEffect(() => {
    if (!open || !auction) return;
    setWinningMembershipId(eligibleMemberships[0]?.id ?? '');
    setActualAuctionDate(auction.scheduledDate || todayISO());
    setWinningBidAmount('');
    setRemarks(auction.remarks || '');
    setError(null);
    setProofResult(null);
    setProofFileName(null);
    setSelectedBidIdx(-1);
    setProofNotice(null);
    lastAutoParsedRef.current = null;
  }, [open, auction, eligibleMemberships]);

  useEffect(() => {
    if (
      open &&
      auction &&
      auction.chitType !== 'fixed' &&
      initialProofFile &&
      lastAutoParsedRef.current !== initialProofFile
    ) {
      lastAutoParsedRef.current = initialProofFile;
      void handleProofFile(initialProofFile, auction);
    }
  }, [open, auction, initialProofFile, handleProofFile]);

  const liveCalc = useMemo(() => {
    if (!auction) return { result: null, bidError: null as string | null };
    if (auction.chitType === 'fixed') {
      return {
        result: calculateAuction({
          chitAmount: auction.chitAmount,
          totalSlots: auction.totalSlots,
          durationMonths: auction.durationMonths,
          monthNumber: auction.monthNumber,
          ownerCommission: '0',
          chitType: 'fixed',
        }),
        bidError: null as string | null,
      };
    }

    const trimmedBid = winningBidAmount.trim();
    if (!trimmedBid) {
      return {
        result: calculateAuction({
          chitAmount: auction.chitAmount,
          totalSlots: auction.totalSlots,
          durationMonths: auction.durationMonths,
          monthNumber: auction.monthNumber,
          ownerCommission: auction.configuredCommission,
          chitType: 'auction',
        }),
        bidError: null as string | null,
      };
    }

    try {
      const calc = calculateAuction({
        chitAmount: auction.chitAmount,
        totalSlots: auction.totalSlots,
        durationMonths: auction.durationMonths,
        monthNumber: auction.monthNumber,
        ownerCommission: auction.configuredCommission,
        chitType: 'auction',
        customBidAmount: trimmedBid,
      });
      if (Number(calc.cashInHand) < 0) {
        return {
          result: calc,
          bidError: 'Winning bid is too high and produces a negative Winner Cash in Hand.',
        };
      }
      return { result: calc, bidError: null as string | null };
    } catch (err) {
      return {
        result: null,
        bidError: err instanceof Error ? err.message : 'Enter a valid winning bid amount.',
      };
    }
  }, [auction, winningBidAmount]);

  if (!auction) return null;
  const p = liveCalc.result ?? {
    ...auction.preview,
    dividendPerSlot: auction.preview.dividendPerSlot ?? '0.00',
    winningBidAmount: null,
  };
  const selectedWinner = eligibleMemberships.find((m) => m.id === winningMembershipId) ?? null;
  const hasCustomBid = !isFixed && winningBidAmount.trim() !== '';

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!winningMembershipId) {
      setError(
        isFixed ? 'Select the slot receiving this month’s payout.' : 'Select the winning membership slot.',
      );
      return;
    }
    if (liveCalc.bidError) {
      setError(liveCalc.bidError);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiPost(`/api/admin/auctions/${auction.id}/finalize`, {
        winningMembershipId,
        actualAuctionDate,
        winningBidAmount: hasCustomBid ? winningBidAmount.trim() : null,
        extractedBids: proofResult?.bids ?? undefined,
        remarks: remarks.trim(),
      });
      onFinalized();
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isFixed
            ? 'Unable to save fixed payout.'
            : 'Unable to finalize auction.',
      );
    } finally {
      setSaving(false);
    }
  };

  const renderConfidence = (bid: ExtractedBidItem) => {
    if (!bid.matchedSlotNumber) {
      return <span className="text-xs text-slate-400">Unmatched</span>;
    }
    const tone =
      bid.confidence === 'high'
        ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
        : bid.confidence === 'medium'
          ? 'text-blue-700 bg-blue-50 border-blue-200'
          : 'text-amber-700 bg-amber-50 border-amber-200';
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <span className={`inline-flex items-center px-1.5 py-0.5 text-[11px] font-medium rounded border ${tone}`}>
          {formatMembershipLabel(bid.matchedSlotNumber)}
        </span>
        <span className="text-xs text-slate-700">{bid.matchedMemberName}</span>
        {bid.alreadyWon && (
          <span className="text-[10px] font-medium text-amber-700">· Already won</span>
        )}
      </div>
    );
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        isFixed
          ? `Record Month ${auction.monthNumber} Fixed Payout`
          : `Finalize Month ${auction.monthNumber} Auction`
      }
      subtitle={
        isFixed
          ? `${auction.chitGroupName} · Fixed payment chit (${auction.durationMonths} months)`
          : `${auction.chitGroupName} · Calculation based on ${auction.totalSlots} membership slots`
      }
      maxWidth={isFixed ? 'lg' : 'xl'}
    >
      {/* WhatsApp Auction Proof AI Upload (Auction-Based only) */}
      {!isFixed && (
        <div className="mb-5 p-4 rounded-xl border border-dashed border-blue-300 bg-blue-50/50">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-900">
                <Sparkles className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                <span>WhatsApp Auction Proof Auto-Fill</span>
              </div>
              <p className="text-xs text-slate-600 mt-0.5">
                Upload a WhatsApp screenshot, PDF, or exported <code className="text-[11px]">.txt</code> chat
                to extract all bids, match enrolled members, and fill this form automatically.
              </p>
            </div>
            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,.pdf,.txt"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleProofFile(file, auction);
                }}
                className="hidden"
              />
              <button
                type="button"
                disabled={parsingProof}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-navy-900 hover:bg-navy-800 rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap cursor-pointer"
              >
                {parsingProof ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Extracting bids...
                  </>
                ) : (
                  <>
                    <FileUp className="w-3.5 h-3.5" />
                    {proofFileName ? 'Upload Another File' : 'Upload WhatsApp Proof'}
                  </>
                )}
              </button>
            </div>
          </div>

          {proofFileName && !parsingProof && proofResult && proofResult.bids.length > 0 && (
            <div className="mt-3 pt-3 border-t border-blue-200/80 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-emerald-800">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Extracted {proofResult.bids.length} bid(s) from {proofFileName}
                  {proofResult.bidMode === 'payout' ? ' (payout amounts converted to discount)' : ''}
                </span>
                <span className="text-[11px] text-slate-500">Click any row to set as winning bid</span>
              </div>

              <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-left text-[11px] font-medium text-slate-500">
                      <th className="py-2 px-3">Participant</th>
                      <th className="py-2 px-3 text-right">
                        {proofResult.bidMode === 'payout' ? 'Bid (Discount)' : 'Bid Amount'}
                      </th>
                      <th className="py-2 px-3">Matched Slot / Member</th>
                      <th className="py-2 px-3 text-right">Result</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {proofResult.bids.map((bid, idx) => {
                      const isWin = idx === selectedBidIdx;
                      return (
                        <tr
                          key={`${bid.participantName}-${bid.rawAmount}-${idx}`}
                          onClick={() => applySelectedBid(proofResult, idx, proofFileName)}
                          className={`cursor-pointer transition-colors ${
                            isWin ? 'bg-emerald-50/80' : 'hover:bg-slate-50'
                          }`}
                        >
                          <td className="py-2 px-3 font-medium text-slate-900 whitespace-nowrap">
                            {bid.participantName}
                          </td>
                          <td className="py-2 px-3 text-right tabular-money text-slate-800 whitespace-nowrap">
                            {proofResult.bidMode === 'payout'
                              ? `${formatINR(bid.rawAmount)} (${formatINR(bid.discountAmount)})`
                              : formatINR(bid.discountAmount)}
                          </td>
                          <td className="py-2 px-3">{renderConfidence(bid)}</td>
                          <td className="py-2 px-3 text-right whitespace-nowrap">
                            {isWin ? (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-800 bg-emerald-100 rounded">
                                <Trophy className="w-3 h-3" />
                                Winner
                              </span>
                            ) : (
                              <span className="text-[11px] text-slate-400">Select</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {proofResult.notes && (
                <p className="text-[11px] text-slate-600">{proofResult.notes}</p>
              )}
            </div>
          )}

          {proofNotice && (
            <div className="mt-3">
              <NoticeBanner tone="warning" message={proofNotice} onDismiss={() => setProofNotice(null)} />
            </div>
          )}
        </div>
      )}

      {!isFixed && !hasCustomBid && p.isSpecialMonth && (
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

      {/* Calculation Breakdown */}
      <dl className="divide-y divide-slate-100 border border-slate-200 rounded-lg px-4 text-sm mb-5">
        <div className="py-2.5 flex justify-between gap-4">
          <dt className="text-slate-600">Chit Amount</dt>
          <dd className="tabular-money font-medium text-slate-900">{formatINR(auction.chitAmount)}</dd>
        </div>
        <div className="py-2.5 flex justify-between gap-4">
          <dt className="text-slate-600">
            {isFixed ? 'Slots · Month' : 'Total Membership Slots (N) · Month (M)'}
          </dt>
          <dd className="tabular-nums text-slate-900">
            {auction.totalSlots} slots · Month {auction.monthNumber} of {auction.durationMonths}
          </dd>
        </div>

        {isFixed ? (
          <>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-600">Fixed Monthly Installment / Slot</dt>
              <dd className="tabular-money font-semibold text-blue-700">
                {formatINR(p.monthlyPayPerSlot)}
              </dd>
            </div>
            <div className="py-3 flex justify-between gap-4">
              <dt className="font-semibold text-slate-900">Fixed Monthly Payout Amount</dt>
              <dd className="tabular-money font-semibold text-emerald-700 text-base">
                {formatINR(p.cashInHand)}
              </dd>
            </div>
          </>
        ) : (
          <>
            {!hasCustomBid && (
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-600">Interest Amount (1.4% fixed)</dt>
                <dd className="tabular-money text-slate-900">{formatINR(p.interestAmount)}</dd>
              </div>
            )}
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-600">
                {hasCustomBid
                  ? 'Winning Bid / Discount (Custom)'
                  : `Discount ${p.isSpecialMonth ? '(Special Month)' : `(× ${p.discountMultiplier})`}`}
              </dt>
              <dd className="tabular-money text-slate-900">{formatINR(p.discountAmount)}</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-600">Dividend Per Slot</dt>
              <dd className="tabular-money text-slate-900">{formatINR(p.dividendPerSlot ?? '0.00')}</dd>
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
          </>
        )}

        {selectedWinner?.isJoint && (
          <div className="py-2.5 flex justify-between gap-4 bg-blue-50/60 -mx-4 px-4">
            <dt className="text-blue-800 font-medium">
              {isFixed ? 'Joint Recipient Split (50/50)' : 'Joint Winner Split (50/50)'}
            </dt>
            <dd className="tabular-money font-semibold text-blue-800">
              {formatINR(calculateMemberShare(p.cashInHand, true))} each
            </dd>
          </div>
        )}
      </dl>

      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <NoticeBanner tone="error" message={error} onDismiss={() => setError(null)} />}

        {eligibleMemberships.length === 0 ? (
          <NoticeBanner
            tone="warning"
            message={
              isFixed
                ? 'No eligible membership slots remain to receive this month’s payout.'
                : 'No eligible membership slots are available to win this auction. Enroll at least one active membership that has not already won.'
            }
          />
        ) : (
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {isFixed ? 'Payout Recipient Slot' : 'Winning Member / Slot'}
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
                  {m.isJoint ? ' (Joint 50/50)' : ''}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className={isFixed ? '' : 'grid sm:grid-cols-2 gap-4'}>
          {!isFixed && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium text-slate-700">
                  Winning Bid Amount (₹ Discount)
                </label>
                {hasCustomBid && (
                  <button
                    type="button"
                    onClick={() => {
                      setWinningBidAmount('');
                      setSelectedBidIdx(-1);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:underline cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Use 1.4% default
                  </button>
                )}
              </div>
              <input
                type="number"
                step="0.01"
                min="0"
                value={winningBidAmount}
                onChange={(e) => setWinningBidAmount(e.target.value)}
                placeholder={`Default: ${Number(auction.preview.discountAmount)}`}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg tabular-money focus:border-blue-700"
              />
              {liveCalc.bidError && (
                <p className="text-xs text-red-600 mt-1">{liveCalc.bidError}</p>
              )}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {isFixed ? 'Payout Date' : 'Auction Date'}
            </label>
            <input
              type="date"
              value={actualAuctionDate}
              onChange={(e) => setActualAuctionDate(e.target.value)}
              required
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">
            {isFixed ? 'Remarks (Optional)' : 'All Bids Summary / Remarks (Optional)'}
          </label>
          <textarea
            rows={2}
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            placeholder={
              isFixed ? 'Optional payout notes' : 'Auto-filled when uploading WhatsApp proof, or enter meeting notes'
            }
            className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>

        <p className="text-xs text-slate-500">
          Confirming locks these amounts permanently as a snapshot for Month {auction.monthNumber}.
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
            disabled={saving || parsingProof || eligibleMemberships.length === 0 || Boolean(liveCalc.bidError)}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
          >
            {saving
              ? 'Saving...'
              : isFixed
                ? 'Confirm & Save Payout'
                : 'Confirm & Save Auction'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
