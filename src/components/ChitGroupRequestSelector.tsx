import { useEffect, useState } from 'react';
import { publicGet } from '../services/api';
import type { PublicChitGroupItem, RequestedSlotType } from '../types';
import { formatINR, formatMonthYear } from '../utils/formatters';

interface ChitGroupRequestSelectorProps {
  selectedGroupId: string | null;
  onSelectGroup: (groupId: string | null) => void;
  selectedSlotType: RequestedSlotType | null;
  onSelectSlotType: (slotType: RequestedSlotType) => void;
}

export function ChitGroupRequestSelector({
  selectedGroupId,
  onSelectGroup,
  selectedSlotType,
  onSelectSlotType,
}: ChitGroupRequestSelectorProps) {
  const [groups, setGroups] = useState<PublicChitGroupItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let active = true;
    publicGet<{ chitGroups: PublicChitGroupItem[] }>('/api/public/chit-groups')
      .then((res) => {
        if (!active) return;
        setGroups(res.chitGroups ?? []);
        setLoadFailed(false);
      })
      .catch(() => {
        if (active) setLoadFailed(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const effectiveSlotType: RequestedSlotType = selectedSlotType ?? 'full';

  return (
    <div className="space-y-3">
      <div>
        <label className="block text-xs font-medium text-slate-700 mb-1.5">
          Select Chit Group to Join
        </label>

        {loading ? (
          <div className="p-3 text-xs text-slate-500 border border-slate-200 rounded-lg bg-slate-50">
            Loading available chit groups...
          </div>
        ) : loadFailed ? (
          <div className="p-3 text-xs text-slate-500 border border-slate-200 rounded-lg bg-slate-50">
            Available chit groups could not be loaded right now. You can still submit your request and let the Owner assign your group.
          </div>
        ) : (
          <div className="space-y-2 max-h-56 overflow-y-auto pr-0.5">
            {groups.map((g) => {
              const isSelected = selectedGroupId === g.id;
              const isFixed = g.chitType === 'fixed';
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => onSelectGroup(g.id)}
                  className={`w-full text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                    isSelected
                      ? 'border-blue-700 bg-blue-50/70 ring-1 ring-blue-700'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-sm font-semibold text-slate-900 truncate">
                        {g.name}
                      </span>
                      <span
                        className={`inline-flex items-center px-1.5 py-0.5 text-[11px] font-medium rounded border shrink-0 ${
                          isFixed
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-blue-50 text-blue-700 border-blue-200'
                        }`}
                      >
                        {g.chitTypeLabel}
                      </span>
                    </div>
                    <span
                      className={`text-[11px] font-medium shrink-0 ${
                        g.openSlots > 0 ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {g.openSlots > 0 ? `${g.openSlots} open slots` : 'Full (Joint / Waitlist)'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1 tabular-money">
                    {formatINR(g.chitAmount)} • {g.durationMonths} Months • Starts{' '}
                    {formatMonthYear(g.startDate)}
                  </p>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => onSelectGroup(null)}
              className={`w-full text-left px-3 py-2.5 rounded-lg border transition-colors cursor-pointer ${
                selectedGroupId === null
                  ? 'border-blue-700 bg-blue-50/70 ring-1 ring-blue-700'
                  : 'border-slate-200 bg-slate-50/50 hover:border-slate-300'
              }`}
            >
              <p className="text-xs font-medium text-slate-800">
                Not sure yet / Let Owner assign
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                The Owner will assign you to the appropriate chit group and slot upon approval.
              </p>
            </button>
          </div>
        )}
      </div>

      <div>
        <label className="block text-xs font-medium text-slate-700 mb-1.5">
          Preferred Slot Type
        </label>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => onSelectSlotType('full')}
            className={`px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
              effectiveSlotType === 'full'
                ? 'border-blue-700 bg-blue-50/70 text-blue-900'
                : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
            }`}
          >
            <span className="block text-xs font-semibold">Full Slot (100%)</span>
            <span className="block text-[11px] text-slate-500">Single member slot</span>
          </button>
          <button
            type="button"
            onClick={() => onSelectSlotType('joint')}
            className={`px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
              effectiveSlotType === 'joint'
                ? 'border-blue-700 bg-blue-50/70 text-blue-900'
                : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
            }`}
          >
            <span className="block text-xs font-semibold">Joint (50/50) Slot</span>
            <span className="block text-[11px] text-slate-500">Shared between 2 members</span>
          </button>
        </div>
      </div>
    </div>
  );
}
