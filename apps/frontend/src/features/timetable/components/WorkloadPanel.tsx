import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { useAuthStore } from '../../../store/auth.store';
import { lockBodyScroll } from '@/lib/body-scroll-lock';
import type {
  TimetableWorkloadStatus,
  TimetableWorkloadSummary,
} from '../utils/timetable-workload';

export interface WorkloadPanelProps {
  open: boolean;
  onClose: () => void;
  summary: TimetableWorkloadSummary | null;
}

const STATUS_LABEL = {
  overload: 'Over',
  under: 'Under',
  full: 'On track',
  idle: 'No load',
} as const;

const STATUS_RANK: Record<TimetableWorkloadStatus, number> = {
  overload: 0,
  under: 1,
  full: 2,
  idle: 3,
};

const STATUS_COLOR: Record<TimetableWorkloadStatus, string> = {
  overload: 'text-red-700',
  under: 'text-amber-700',
  full: 'text-emerald-700',
  idle: 'text-slate-500',
};

function formatHours(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

export default function WorkloadPanel({
  open,
  onClose,
  summary,
}: WorkloadPanelProps) {
  const profile = useAuthStore((s) => s.profile);

  useEffect(() => {
    if (!open) return;
    const unlock = lockBodyScroll();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      unlock();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open || !summary) return null;

  const role = profile?.role;
  const reportPath =
    role === 'administrator' ||
    role === 'college_dean' ||
    role === 'college_secretary'
      ? '/dean/reports/workload'
      : '/reports/workload';

  const rosterRows = [...summary.rows].sort((a, b) => {
    const rank = STATUS_RANK[a.status] - STATUS_RANK[b.status];
    if (rank !== 0) return rank;
    return `${a.lastName}, ${a.firstName}`.localeCompare(
      `${b.lastName}, ${b.firstName}`,
    );
  });

  const stats = [
    { label: 'Over', value: summary.over, dot: 'bg-red-500', color: 'text-red-700' },
    { label: 'Under', value: summary.under, dot: 'bg-amber-500', color: 'text-amber-700' },
    { label: 'On track', value: summary.onTrack, dot: 'bg-emerald-500', color: 'text-emerald-700' },
    { label: 'No load', value: summary.noLoad, dot: 'bg-slate-400', color: 'text-slate-500' },
  ];

  return createPortal(
    <div className="fixed inset-0 z-40 flex">
      <div
        className="absolute inset-0 bg-black/30 animate-backdrop-in"
        onClick={onClose}
        aria-hidden
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Faculty workload"
        className="relative ml-auto flex h-full w-full max-w-md flex-col bg-surface-container-lowest shadow-2xl animate-slide-in"
      >
        <div className="flex items-center justify-between border-b border-surface-variant px-4 py-3">
          <div>
            <h2 className="text-sm font-bold text-on-surface">Faculty workload</h2>
            <p className="text-[11px] text-on-surface-variant">
              {summary.total} faculty in scope
            </p>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center text-on-surface-variant transition hover:bg-surface-container"
          >
            ×
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4">
          <div className="grid grid-cols-2 gap-2">
            {stats.map((stat) => (
              <div
                key={stat.label}
                className="flex items-center justify-between border border-outline-variant bg-surface-container-low px-3 py-2"
              >
                <span className="flex items-center gap-1.5 text-xs text-on-surface-variant">
                  <span className={`h-1.5 w-1.5 rounded-full ${stat.dot}`} aria-hidden />
                  {stat.label}
                </span>
                <span className={`text-sm font-bold tabular-nums ${stat.color}`}>
                  {stat.value}
                </span>
              </div>
            ))}
          </div>

          <section className="mt-5">
            <h3 className="text-xs font-bold uppercase tracking-wide text-on-surface-variant">
              Faculty load
            </h3>
            <ul className="mt-2 divide-y divide-outline-variant">
              {rosterRows.map((row) => (
                <li
                  key={row.facultyId}
                  className="flex items-center justify-between gap-2 py-2"
                >
                  <span className="min-w-0 truncate text-xs font-semibold text-on-surface">
                    {row.lastName}, {row.firstName}
                  </span>
                  <span
                    className={`shrink-0 text-[11px] font-bold tabular-nums ${STATUS_COLOR[row.status]}`}
                  >
                    {formatHours(row.assignedHours)}h /{' '}
                    {formatHours(row.requiredHours)}h · {STATUS_LABEL[row.status]}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <div className="border-t border-surface-variant px-4 py-3">
          <Link
            to={reportPath}
            className="inline-flex min-h-8 items-center text-xs font-bold text-primary hover:underline"
          >
            Workload report
          </Link>
        </div>
      </aside>
    </div>,
    document.body,
  );
}
