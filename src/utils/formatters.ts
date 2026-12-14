import Decimal from 'decimal.js';

const inrWholeFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const inrDecimalFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatINR(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '₹0';
  try {
    const dec = new Decimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const num = dec.toNumber();
    if (!Number.isFinite(num)) return '₹0';
    return dec.isInteger() ? inrWholeFormatter.format(num) : inrDecimalFormatter.format(num);
  } catch {
    return '₹0';
  }
}

export function formatDate(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const raw = isoDate.length === 10 ? `${isoDate}T00:00:00` : isoDate;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatMonthYear(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const raw = isoDate.length === 10 ? `${isoDate}T00:00:00` : isoDate;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString('en-IN', {
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTime(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

export function formatMembershipLabel(membershipNumber: number): string {
  return `Slot #${String(membershipNumber).padStart(2, '0')}`;
}

export function getStatusTextClass(status: string): string {
  switch (status) {
    case 'Active':
    case 'Paid':
    case 'Finalized':
    case 'Completed':
    case 'active':
      return 'text-emerald-700 font-medium';
    case 'Partially Paid':
    case 'Registration Open':
    case 'Pending':
    case 'pending':
      return 'text-amber-700 font-medium';
    case 'Upcoming':
    case 'Scheduled':
      return 'text-blue-700 font-medium';
    case 'Overdue':
    case 'Withdrawn':
    case 'Suspended':
    case 'suspended':
      return 'text-red-700 font-medium';
    case 'Closed':
    case 'Inactive':
      return 'text-slate-500 font-medium';
    default:
      return 'text-slate-700 font-medium';
  }
}

export const DEFAULT_LOGO_PATH = '/assets/aistudio/logo_001e0cf2.jpeg';
