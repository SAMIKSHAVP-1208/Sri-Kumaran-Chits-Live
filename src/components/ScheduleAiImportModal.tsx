import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  FileUp,
  Loader2,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import {
  apiGet,
  confirmScheduleImport,
  parseScheduleImportFile,
} from '../services/api';
import type {
  AiImportDocType,
  AiImportedRow,
  ChitGroupItem,
  MembershipItem,
  PaymentMethod,
} from '../types';
import { formatINR, formatMembershipLabel, todayISO } from '../utils/formatters';
import { Modal } from './Modal';
import { NoticeBanner } from './UiStates';

interface ScheduleAiImportModalProps {
  open: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
  chitGroups: ChitGroupItem[];
  defaultGroupId?: string | null;
  initialMemberships?: MembershipItem[];
  lockGroupSelection?: boolean;
}

const DOC_TYPE_OPTIONS: Array<{ value: 'auto' | AiImportDocType; label: string }> = [
  { value: 'auto', label: 'Auto-Detect' },
  { value: 'schedule', label: 'Chit Schedule' },
  { value: 'bids', label: 'Auction Bid Sheet' },
  { value: 'payments', label: 'Member Payment List' },
];

const PAYMENT_METHODS: PaymentMethod[] = ['UPI', 'Cash', 'Bank Transfer', 'Other'];

export function ScheduleAiImportModal({
  open,
  onClose,
  onSaved,
  chitGroups,
  defaultGroupId = null,
  initialMemberships,
  lockGroupSelection = false,
}: ScheduleAiImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const loadedGroupMembersRef = useRef<string | null>(null);

  const [step, setStep] = useState<'upload' | 'preview'>('upload');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [importHint, setImportHint] = useState<'auto' | AiImportDocType>('auto');
  const [targetGroupId, setTargetGroupId] = useState<string>('');
  const [importType, setImportType] = useState<AiImportDocType>('schedule');
  const [summaryNotes, setSummaryNotes] = useState<string>('');
  const [rows, setRows] = useState<AiImportedRow[]>([]);
  const [memberships, setMemberships] = useState<MembershipItem[]>([]);
  const [loadingMemberships, setLoadingMemberships] = useState(false);

  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const targetGroup = useMemo(
    () => chitGroups.find((g) => g.id === targetGroupId) ?? null,
    [chitGroups, targetGroupId],
  );

  const activeMemberships = useMemo(
    () => memberships.filter((m) => m.status !== 'Withdrawn'),
    [memberships],
  );

  const loadGroupMemberships = useCallback(async (groupId: string) => {
    if (!groupId) {
      setMemberships([]);
      loadedGroupMembersRef.current = null;
      return [];
    }
    setLoadingMemberships(true);
    try {
      const detail = await apiGet<{ memberships: MembershipItem[] }>(
        `/api/admin/chit-groups/${groupId}`,
      );
      setMemberships(detail.memberships);
      loadedGroupMembersRef.current = groupId;
      return detail.memberships;
    } catch {
      setMemberships([]);
      return [];
    } finally {
      setLoadingMemberships(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setStep('upload');
    setSelectedFile(null);
    setImportHint('auto');
    const initialGroup = defaultGroupId || (chitGroups.length === 1 ? chitGroups[0].id : '');
    setTargetGroupId(initialGroup);
    setImportType('schedule');
    setSummaryNotes('');
    setRows([]);
    setError(null);
    setParsing(false);
    setSaving(false);
    setDragActive(false);

    if (initialGroup && initialMemberships && initialGroup === defaultGroupId) {
      setMemberships(initialMemberships);
      loadedGroupMembersRef.current = initialGroup;
    } else if (initialGroup) {
      void loadGroupMemberships(initialGroup);
    } else {
      setMemberships([]);
      loadedGroupMembersRef.current = null;
    }
  }, [open, defaultGroupId, chitGroups, initialMemberships, loadGroupMemberships]);

  const rematchRowsAgainstMemberships = useCallback(
    (currentRows: AiImportedRow[], groupSlots: MembershipItem[]) => {
      const validSlots = groupSlots.filter((m) => m.status !== 'Withdrawn');
      const bySlot = new Map(validSlots.map((m) => [m.membershipNumber, m]));
      return currentRows.map((row) => {
        // Keep if already belongs to this group's memberships
        const existingMatch = row.matchedMembershipId
          ? validSlots.find((m) => m.id === row.matchedMembershipId)
          : undefined;
        let matched = existingMatch ?? null;

        if (!matched && row.slotNumber) {
          matched = bySlot.get(row.slotNumber) ?? null;
        }
        if (!matched && row.memberName.trim()) {
          const needle = row.memberName.trim().toLowerCase();
          matched =
            validSlots.find((m) =>
              m.customers.some(
                (c) =>
                  c.fullName.toLowerCase() === needle ||
                  c.fullName.toLowerCase().includes(needle) ||
                  needle.includes(c.fullName.toLowerCase()),
              ),
            ) ?? null;
        }

        if (!matched) {
          return {
            ...row,
            matchedMembershipId: null,
            matchedCustomerId: null,
            matchedMemberName: null,
            matchConfidence: 'none' as const,
          };
        }

        const matchedNames = matched.customers.map((c) => c.fullName).join(' & ');
        const preferredCust =
          matched.customers.find(
            (c) =>
              row.memberName.toLowerCase().includes(c.fullName.toLowerCase()) ||
              c.fullName.toLowerCase().includes(row.memberName.toLowerCase()),
          ) ??
          matched.customers.find((c) => c.isPrimary) ??
          matched.customers[0];

        return {
          ...row,
          slotNumber: matched.membershipNumber,
          matchedMembershipId: matched.id,
          matchedCustomerId: preferredCust?.customerId ?? null,
          matchedMemberName: matchedNames || `Slot #${matched.membershipNumber}`,
          matchConfidence: existingMatch ? row.matchConfidence : ('medium' as const),
        };
      });
    },
    [],
  );

  const handleGroupChangeInPreview = async (nextGroupId: string) => {
    setTargetGroupId(nextGroupId);
    setError(null);
    if (!nextGroupId) {
      setMemberships([]);
      return;
    }
    const fetched = await loadGroupMemberships(nextGroupId);
    setRows((prev) => rematchRowsAgainstMemberships(prev, fetched));
  };

  const handleAnalyzeFile = async (fileToAnalyze: File | null = selectedFile) => {
    if (!fileToAnalyze) {
      setError('Please choose an image, WhatsApp screenshot, PDF, or text file first.');
      return;
    }
    setParsing(true);
    setError(null);
    try {
      const parsed = await parseScheduleImportFile({
        file: fileToAnalyze,
        chitGroupId: targetGroupId || null,
        importHint,
      });

      const resolvedGroupId = parsed.suggestedGroupId || targetGroupId || '';
      if (resolvedGroupId) {
        setTargetGroupId(resolvedGroupId);
      }

      let groupSlots = memberships;
      if (resolvedGroupId && resolvedGroupId !== loadedGroupMembersRef.current) {
        groupSlots = await loadGroupMemberships(resolvedGroupId);
      }

      setImportType(parsed.detectedType);
      setSummaryNotes(parsed.summaryNotes);
      setRows(
        parsed.rows.length > 0 && groupSlots.length > 0
          ? rematchRowsAgainstMemberships(parsed.rows, groupSlots)
          : parsed.rows,
      );
      setStep('preview');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to analyze this file with Gemini AI. Please try again.',
      );
    } finally {
      setParsing(false);
    }
  };

  const updateRow = (rowId: string, patch: Partial<AiImportedRow>) => {
    setRows((prev) => prev.map((r) => (r.id === rowId ? { ...r, ...patch } : r)));
  };

  const handleRowMembershipSelect = (rowId: string, membershipId: string) => {
    if (!membershipId) {
      updateRow(rowId, {
        matchedMembershipId: null,
        matchedCustomerId: null,
        matchedMemberName: null,
        matchConfidence: 'none',
      });
      return;
    }
    const slot = activeMemberships.find((m) => m.id === membershipId);
    if (!slot) return;
    const names = slot.customers.map((c) => c.fullName).join(' & ');
    const primary = slot.customers.find((c) => c.isPrimary) ?? slot.customers[0];
    updateRow(rowId, {
      matchedMembershipId: slot.id,
      matchedCustomerId: primary?.customerId ?? null,
      matchedMemberName: names || formatMembershipLabel(slot.membershipNumber),
      slotNumber: slot.membershipNumber,
      matchConfidence: 'high',
    });
  };

  const handleAddBlankRow = () => {
    const nextIdx = rows.length + 1;
    setRows((prev) => [
      ...prev,
      {
        id: `ai-manual-${Date.now()}-${nextIdx}`,
        included: true,
        memberName: '',
        slotNumber: null,
        monthNumber: prev[prev.length - 1]?.monthNumber ?? 1,
        amount: '',
        discountOrBid: '',
        paymentDate: importType === 'payments' ? todayISO() : '',
        paymentMethod: 'UPI',
        isWinner: importType !== 'payments',
        notes: '',
        matchedMembershipId: null,
        matchedCustomerId: null,
        matchedMemberName: null,
        matchConfidence: 'none',
      },
    ]);
  };

  const handleRemoveRow = (rowId: string) => {
    setRows((prev) => prev.filter((r) => r.id !== rowId));
  };

  const includedCount = useMemo(
    () => rows.filter((r) => r.included).length,
    [rows],
  );

  const allIncluded = rows.length > 0 && includedCount === rows.length;

  const handleConfirmSave = async () => {
    setError(null);
    if (!targetGroupId) {
      setError('Select the target Chit Group before saving.');
      return;
    }
    const toSave = rows.filter((r) => r.included);
    if (toSave.length === 0) {
      setError('Select at least one row to save.');
      return;
    }

    setSaving(true);
    try {
      const res = await confirmScheduleImport({
        chitGroupId: targetGroupId,
        importType,
        rows: toSave,
        sourceFileName: selectedFile?.name,
      });
      onSaved(res.message);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save imported records.');
    } finally {
      setSaving(false);
    }
  };

  const isTargetFixed = targetGroup?.chitType === 'fixed';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Import from Image / PDF (AI)"
      subtitle={
        step === 'upload'
          ? 'Upload a WhatsApp screenshot, photo, PDF, or text export of an auction bid sheet, chit schedule, or member payment list.'
          : 'Review and edit the extracted rows below before confirming and saving to the database.'
      }
      maxWidth={step === 'preview' ? '4xl' : 'xl'}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,.pdf,.txt"
        onChange={(e) => {
          const f = e.target.files?.[0] ?? null;
          e.target.value = '';
          if (f) {
            setSelectedFile(f);
            setError(null);
          }
        }}
        className="hidden"
      />

      {error && (
        <div className="mb-4">
          <NoticeBanner tone="error" message={error} onDismiss={() => setError(null)} />
        </div>
      )}

      {step === 'upload' ? (
        <div className="space-y-5">
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Target Chit Group
              </label>
              {lockGroupSelection && targetGroup ? (
                <div className="px-3.5 py-2 text-sm border border-slate-200 rounded-lg bg-slate-50 text-slate-900 font-medium flex items-center justify-between gap-2">
                  <span className="truncate">{targetGroup.name}</span>
                  <span
                    className={`text-[11px] px-1.5 py-0.5 rounded border shrink-0 ${
                      targetGroup.chitType === 'fixed'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-white text-slate-600 border-slate-200'
                    }`}
                  >
                    {targetGroup.chitType === 'fixed' ? 'Fixed' : 'Auction'}
                  </span>
                </div>
              ) : (
                <select
                  value={targetGroupId}
                  onChange={(e) => setTargetGroupId(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Auto-detect / Select after scan</option>
                  {chitGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name} ({g.chitType === 'fixed' ? 'Fixed' : 'Auction'} · {formatINR(g.chitAmount)})
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Document Format
              </label>
              <select
                value={importHint}
                onChange={(e) => setImportHint(e.target.value as 'auto' | AiImportDocType)}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {DOC_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              const f = e.dataTransfer.files?.[0] ?? null;
              if (f) {
                setSelectedFile(f);
                setError(null);
              }
            }}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className={`rounded-xl border-2 border-dashed p-8 text-center transition-colors cursor-pointer ${
              dragActive
                ? 'border-blue-600 bg-blue-50'
                : 'border-slate-300 bg-slate-50/60 hover:border-blue-400 hover:bg-blue-50/30'
            }`}
          >
            <div className="mx-auto w-11 h-11 rounded-full bg-blue-50 text-blue-700 flex items-center justify-center mb-3">
              <UploadCloud className="w-5 h-5" />
            </div>
            {selectedFile ? (
              <div className="space-y-1">
                <p className="text-sm font-semibold text-slate-900">{selectedFile.name}</p>
                <p className="text-xs text-slate-500">
                  {(selectedFile.size / 1024).toFixed(1)} KB · Click or drop another file to replace
                </p>
              </div>
            ) : (
              <div className="space-y-1">
                <p className="text-sm font-medium text-slate-900">
                  Click to choose a file or drag and drop here
                </p>
                <p className="text-xs text-slate-500">
                  Supports WhatsApp screenshots, photos (JPG, PNG, WebP), PDFs, and{' '}
                  <code className="text-[11px]">.txt</code> chat exports (max 10 MB)
                </p>
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={parsing}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!selectedFile || parsing}
              onClick={() => void handleAnalyzeFile()}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 cursor-pointer"
            >
              {parsing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Extracting with Gemini AI...
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  Analyze with Gemini AI
                </>
              )}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
            <div className="flex flex-wrap items-center gap-3 flex-1 min-w-0">
              <div className="min-w-[220px] flex-1 max-w-xs">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Target Chit Group
                </label>
                {lockGroupSelection && targetGroup ? (
                  <div className="px-3 py-1.5 text-sm font-medium text-slate-900 bg-white border border-slate-200 rounded-lg">
                    {targetGroup.name} ({targetGroup.chitType === 'fixed' ? 'Fixed' : 'Auction'})
                  </div>
                ) : (
                  <select
                    value={targetGroupId}
                    onChange={(e) => void handleGroupChangeInPreview(e.target.value)}
                    className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Select target Chit Group...</option>
                    {chitGroups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name} ({g.chitType === 'fixed' ? 'Fixed' : 'Auction'})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="min-w-[190px]">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Import Mode
                </label>
                <select
                  value={importType}
                  onChange={(e) => setImportType(e.target.value as AiImportDocType)}
                  className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="schedule">Chit Schedule / Monthly Payouts</option>
                  <option value="bids">Auction Bid Sheet</option>
                  <option value="payments">Member Payment List</option>
                </select>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setStep('upload');
                setError(null);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Upload Another File
            </button>
          </div>

          {summaryNotes && (
            <div className="flex items-start gap-2.5 p-3 rounded-lg bg-blue-50/70 border border-blue-200 text-xs text-slate-700">
              <CheckCircle2 className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold text-slate-900">
                  Extracted {rows.length} row(s)
                  {selectedFile ? ` from ${selectedFile.name}` : ''}:
                </span>{' '}
                {summaryNotes}
              </div>
            </div>
          )}

          {isTargetFixed && (
            <NoticeBanner
              tone="info"
              message="Fixed Payment Chit (1.4% rule): Fixed monthly schedule amounts and Month 2 / Final Month ₹0 rules remain locked and preserved automatically."
            />
          )}

          {loadingMemberships && (
            <p className="text-xs text-slate-500 flex items-center gap-1.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Loading enrolled slots for member matching...
            </p>
          )}

          {rows.length === 0 ? (
            <div className="p-8 text-center border border-slate-200 rounded-xl bg-slate-50/50 space-y-3">
              <FileUp className="w-6 h-6 text-slate-400 mx-auto" />
              <p className="text-sm font-medium text-slate-800">
                No table rows were extracted from this document.
              </p>
              <p className="text-xs text-slate-500">
                You can add rows manually below or upload a clearer image or PDF.
              </p>
              <button
                type="button"
                onClick={handleAddBlankRow}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Row Manually
              </button>
            </div>
          ) : (
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto max-h-[46vh]">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-left text-[11px] font-medium text-slate-500">
                    <tr>
                      <th className="py-2.5 px-3 w-8">
                        <input
                          type="checkbox"
                          checked={allIncluded}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setRows((prev) => prev.map((r) => ({ ...r, included: checked })));
                          }}
                          aria-label="Select all rows"
                          className="rounded border-slate-300 cursor-pointer"
                        />
                      </th>
                      <th className="py-2.5 px-2 min-w-[140px]">Member Name</th>
                      <th className="py-2.5 px-2 min-w-[180px]">Enrolled Slot Match</th>
                      <th className="py-2.5 px-2 w-16">Slot #</th>
                      <th className="py-2.5 px-2 w-16">Month</th>
                      <th className="py-2.5 px-2 w-24">Amount (₹)</th>
                      <th className="py-2.5 px-2 w-24">Discount / Bid (₹)</th>
                      {importType === 'payments' ? (
                        <>
                          <th className="py-2.5 px-2 w-28">Date</th>
                          <th className="py-2.5 px-2 w-28">Method</th>
                        </>
                      ) : (
                        <>
                          <th className="py-2.5 px-2 w-28">Date</th>
                          <th className="py-2.5 px-2 text-center w-20">
                            {importType === 'bids' ? 'Winner' : 'Finalize'}
                          </th>
                        </>
                      )}
                      <th className="py-2.5 px-2 min-w-[110px]">Notes</th>
                      <th className="py-2.5 px-2 w-8"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {rows.map((row) => {
                      const matchedSlot = row.matchedMembershipId
                        ? activeMemberships.find((m) => m.id === row.matchedMembershipId) ?? null
                        : null;
                      return (
                        <tr
                          key={row.id}
                          className={row.included ? 'hover:bg-slate-50/70' : 'bg-slate-50/70 opacity-60'}
                        >
                          <td className="py-2 px-3 align-top">
                            <input
                              type="checkbox"
                              checked={row.included}
                              onChange={(e) => updateRow(row.id, { included: e.target.checked })}
                              aria-label={`Include row ${row.memberName}`}
                              className="mt-1.5 rounded border-slate-300 cursor-pointer"
                            />
                          </td>
                          <td className="py-2 px-2 align-top">
                            <input
                              type="text"
                              value={row.memberName}
                              onChange={(e) => updateRow(row.id, { memberName: e.target.value })}
                              placeholder="Member name"
                              className="w-full px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                            />
                          </td>
                          <td className="py-2 px-2 align-top space-y-1">
                            <select
                              value={row.matchedMembershipId ?? ''}
                              onChange={(e) => handleRowMembershipSelect(row.id, e.target.value)}
                              className="w-full px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                            >
                              <option value="">
                                {row.slotNumber
                                  ? `Auto by Slot #${String(row.slotNumber).padStart(2, '0')}`
                                  : 'Unmatched (Select slot...)'}
                              </option>
                              {activeMemberships.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {formatMembershipLabel(m.membershipNumber)} ·{' '}
                                  {m.customers.map((c) => c.fullName).join(' & ')}
                                  {m.isJoint ? ' (Joint)' : ''}
                                </option>
                              ))}
                            </select>
                            {importType === 'payments' &&
                              matchedSlot &&
                              matchedSlot.customers.length > 1 && (
                                <select
                                  value={row.matchedCustomerId ?? ''}
                                  onChange={(e) =>
                                    updateRow(row.id, { matchedCustomerId: e.target.value || null })
                                  }
                                  className="w-full px-2 py-1 text-[11px] border border-blue-200 rounded bg-blue-50/50 text-blue-900"
                                >
                                  {matchedSlot.customers.map((c) => (
                                    <option key={c.customerId} value={c.customerId}>
                                      Paid by: {c.fullName}
                                    </option>
                                  ))}
                                </select>
                              )}
                          </td>
                          <td className="py-2 px-2 align-top">
                            <input
                              type="number"
                              min={1}
                              value={row.slotNumber ?? ''}
                              onChange={(e) => {
                                const val = e.target.value ? Number(e.target.value) : null;
                                updateRow(row.id, { slotNumber: val });
                              }}
                              placeholder="#"
                              className="w-full px-2 py-1 text-xs border border-slate-300 rounded bg-white tabular-nums"
                            />
                          </td>
                          <td className="py-2 px-2 align-top">
                            <input
                              type="number"
                              min={1}
                              max={targetGroup?.durationMonths ?? 100}
                              value={row.monthNumber ?? ''}
                              onChange={(e) => {
                                const val = e.target.value ? Number(e.target.value) : null;
                                updateRow(row.id, { monthNumber: val });
                              }}
                              placeholder="Mo"
                              className="w-full px-2 py-1 text-xs border border-slate-300 rounded bg-white tabular-nums"
                            />
                          </td>
                          <td className="py-2 px-2 align-top">
                            <input
                              type="number"
                              step="0.01"
                              min={0}
                              value={row.amount}
                              onChange={(e) => updateRow(row.id, { amount: e.target.value })}
                              placeholder="0.00"
                              className="w-full px-2 py-1 text-xs border border-slate-300 rounded bg-white tabular-money"
                            />
                          </td>
                          <td className="py-2 px-2 align-top">
                            {isTargetFixed && importType !== 'bids' ? (
                              <span
                                title="Fixed Payment Chit uses the locked 1.4% monthly discount schedule"
                                className="inline-block px-2 py-1 text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded whitespace-nowrap"
                              >
                                1.4% Fixed
                              </span>
                            ) : (
                              <input
                                type="number"
                                step="0.01"
                                min={0}
                                value={row.discountOrBid}
                                onChange={(e) => updateRow(row.id, { discountOrBid: e.target.value })}
                                placeholder="0.00"
                                className="w-full px-2 py-1 text-xs border border-slate-300 rounded bg-white tabular-money"
                              />
                            )}
                          </td>
                          {importType === 'payments' ? (
                            <>
                              <td className="py-2 px-2 align-top">
                                <input
                                  type="date"
                                  value={row.paymentDate}
                                  onChange={(e) => updateRow(row.id, { paymentDate: e.target.value })}
                                  className="w-full px-1.5 py-1 text-xs border border-slate-300 rounded bg-white"
                                />
                              </td>
                              <td className="py-2 px-2 align-top">
                                <select
                                  value={row.paymentMethod}
                                  onChange={(e) =>
                                    updateRow(row.id, {
                                      paymentMethod: e.target.value as PaymentMethod,
                                    })
                                  }
                                  className="w-full px-1.5 py-1 text-xs border border-slate-300 rounded bg-white"
                                >
                                  {PAYMENT_METHODS.map((m) => (
                                    <option key={m} value={m}>
                                      {m}
                                    </option>
                                  ))}
                                </select>
                              </td>
                            </>
                          ) : (
                            <>
                              <td className="py-2 px-2 align-top">
                                <input
                                  type="date"
                                  value={row.paymentDate}
                                  onChange={(e) => updateRow(row.id, { paymentDate: e.target.value })}
                                  className="w-full px-1.5 py-1 text-xs border border-slate-300 rounded bg-white"
                                />
                              </td>
                              <td className="py-2 px-2 align-top text-center">
                                <input
                                  type="checkbox"
                                  checked={row.isWinner}
                                  onChange={(e) => updateRow(row.id, { isWinner: e.target.checked })}
                                  aria-label="Mark as winning / finalized recipient"
                                  className="mt-1.5 rounded border-slate-300 cursor-pointer"
                                />
                              </td>
                            </>
                          )}
                          <td className="py-2 px-2 align-top">
                            <input
                              type="text"
                              value={row.notes}
                              onChange={(e) => updateRow(row.id, { notes: e.target.value })}
                              placeholder="Notes"
                              className="w-full px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                            />
                          </td>
                          <td className="py-2 px-2 align-top text-right">
                            <button
                              type="button"
                              onClick={() => handleRemoveRow(row.id)}
                              aria-label="Remove row"
                              className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleAddBlankRow}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Row
              </button>
              <span className="text-xs text-slate-500">
                {includedCount} of {rows.length} row(s) selected
              </span>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onClose}
                disabled={saving}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving || includedCount === 0 || !targetGroupId}
                onClick={() => void handleConfirmSave()}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                {saving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  'Confirm & Save'
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
