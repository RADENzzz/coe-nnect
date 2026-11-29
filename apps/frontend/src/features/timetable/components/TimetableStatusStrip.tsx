import { Link } from 'react-router-dom';
import type { TimetableWorkloadCounts } from '../utils/timetable-workload';

export interface TimetableStatusStripProps {
  workload: TimetableWorkloadCounts | null;
  missingSlots: number | null;
  coverageLabel: string | null;
  hiddenElectives: number;
  loading?: boolean;
  onOpenCoverage: () => void;
  onOpenWorkload: () => void;
}

const CHIP_CLASS =
  'inline-flex min-h-8 items-center gap-1.5 rounded-full border border-outline-variant bg-surface-container-low px-2.5 text-xs font-semibold text-on-surface-variant transition hover:bg-surface-container';

export default function TimetableStatusStrip({
  workload,
  missingSlots,
  coverageLabel,
  hiddenElectives,
  loading,
  onOpenCoverage,
  onOpenWorkload,
}: TimetableStatusStripProps) {
  if (
    !workload &&
    coverageLabel === null &&
    !missingSlots &&
    hiddenElectives === 0
  ) {
    return null;
  }

  return (
    <div
      className="mb-3 flex flex-wrap items-center gap-2"
      aria-label="Planning status"
      aria-busy={loading}
    >
      {workload && (
        <button
          type="button"
          aria-label="Workload summary"
          onClick={onOpenWorkload}
          className={CHIP_CLASS}
        >
          <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden />
          <span className="tabular-nums">
            Workload:{' '}
            <strong className="font-bold text-on-surface">{workload.over}</strong>{' '}
            over · <strong className="font-bold text-on-surface">{workload.under}</strong>{' '}
            under ·{' '}
            <strong className="font-bold text-on-surface">{workload.onTrack}</strong>{' '}
            on track ·{' '}
            <strong className="font-bold text-on-surface">{workload.noLoad}</strong>{' '}
            no load
          </span>
        </button>
      )}

      {coverageLabel !== null && (
        <button
          type="button"
          aria-label="Prospectus coverage"
          onClick={onOpenCoverage}
          className={CHIP_CLASS}
        >
          <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden />
          <span className="tabular-nums">{coverageLabel}</span>
          <span className="font-bold text-primary">View</span>
        </button>
      )}

      {missingSlots !== null && missingSlots > 0 && (
        <button
          type="button"
          aria-label="Slots not plotted"
          onClick={onOpenCoverage}
          className={CHIP_CLASS}
        >
          <span className="h-1.5 w-1.5 rounded-full bg-rose-500" aria-hidden />
          <span className="tabular-nums">{missingSlots} slots not plotted</span>
          <span className="font-bold text-primary">View</span>
        </button>
      )}

      {hiddenElectives > 0 && (
        <Link to="/prospectus" aria-label="Empty elective fields hidden" className={CHIP_CLASS}>
          <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden />
          <span className="tabular-nums">
            {hiddenElectives} elective fields hidden
          </span>
          <span className="font-bold text-primary">Fill</span>
        </Link>
      )}
    </div>
  );
}
