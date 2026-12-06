import type { RepairStatus, SeverityLevel } from '../shared/types';

/**
 * Semantic severity display without static pill boxes.
 * Pairs explicit text labels with WCAG-accessible color tokens and geometric markers.
 */
export function SeverityText({ severity, score }: { severity: SeverityLevel; score?: number }) {
  const colorClass =
    severity === 'High'
      ? 'text-red-700'
      : severity === 'Medium'
        ? 'text-amber-700'
        : 'text-emerald-700';

  const markerClass =
    severity === 'High'
      ? 'bg-red-600'
      : severity === 'Medium'
        ? 'bg-amber-500'
        : 'bg-emerald-600';

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${colorClass}`}>
      <span className={`w-2 h-2 rounded-xs shrink-0 ${markerClass}`} aria-hidden="true" />
      <span>{severity} Risk</span>
      {typeof score === 'number' && (
        <span className="font-mono tabular-nums text-slate-500 font-medium">({score.toFixed(1)})</span>
      )}
    </span>
  );
}

export function StatusText({ status }: { status: RepairStatus | string }) {
  const colorClass =
    status === 'Resolved'
      ? 'text-emerald-700'
      : status === 'In Progress'
        ? 'text-orange-700'
        : status === 'Assigned'
          ? 'text-sky-700'
          : status === 'Under Review'
            ? 'text-amber-700'
            : 'text-slate-700';

  return <span className={`text-xs font-medium whitespace-nowrap ${colorClass}`}>{status}</span>;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  });
}
