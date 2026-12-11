import type { ReactNode } from 'react';

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="py-12 px-6 text-center">
      <p className="text-sm font-semibold text-slate-900">{title}</p>
      <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto leading-relaxed">{description}</p>
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

export function NoticeBanner({
  tone,
  message,
  onDismiss,
}: {
  tone: 'error' | 'success' | 'info' | 'warning';
  message: string;
  onDismiss?: () => void;
}) {
  const styles: Record<typeof tone, string> = {
    error: 'bg-red-50 border-red-200 text-red-800',
    success: 'bg-emerald-50 border-emerald-200 text-emerald-800',
    warning: 'bg-amber-50 border-amber-200 text-amber-900',
    info: 'bg-slate-50 border-slate-200 text-slate-700',
  };

  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`flex items-start justify-between gap-4 px-4 py-3 text-sm rounded-lg border ${styles[tone]}`}
    >
      <span className="leading-relaxed">{message}</span>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="text-xs font-medium underline underline-offset-2 shrink-0 cursor-pointer"
        >
          Dismiss
        </button>
      )}
    </div>
  );
}

export function TableSkeleton({ rows = 5, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="p-6 space-y-3" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="grid gap-4" style={undefined}>
          <div className="flex items-center gap-4">
            {Array.from({ length: cols }).map((__, c) => (
              <div
                key={c}
                className="h-5 flex-1 rounded bg-slate-100 animate-pulse"
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
