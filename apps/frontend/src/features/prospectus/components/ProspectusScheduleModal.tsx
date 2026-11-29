import { useEffect, useState } from 'react';
import type { ProspectusRecord } from '../../../api/prospectus.api';
import Modal from '../../../components/ui/Modal';
import Icon from '../../../components/ui/Icon';
import { useFeedback } from '../../../components/ui/FeedbackToast';
import { extractApiError } from '../../../lib/api-error';
import {
  DURATION_PRESETS_MINUTES,
  MEETING_PATTERN_LIMITS,
  buildMeetingPatternPatch,
  formatDurationLabel,
  minuteOptions,
  normalizeMeetingPatternDraft,
  validateMeetingPattern,
  type MeetingPatternDraft,
  type MeetingPatternPatch,
} from '../utils/meeting-pattern';

interface Props {
  open: boolean;
  onClose: () => void;
  entry: ProspectusRecord | null;
  canWrite: boolean;
  onSave: (id: string, patch: MeetingPatternPatch) => Promise<void>;
}

type MeetingField = keyof MeetingPatternDraft;

const ERROR_PREFIX: Record<MeetingField, string> = {
  lectureSessionsPerWeek: 'Lecture sessions',
  lectureMinutesPerSession: 'Lecture minutes',
  labSessionsPerWeek: 'Lab sessions',
  labMinutesPerSession: 'Lab minutes',
};

/**
 * Focused window for the four prospectus meeting-pattern fields only.
 * Days and times remain on timetable schedule rows.
 */
export default function ProspectusScheduleModal({
  open,
  onClose,
  entry,
  canWrite,
  onSave,
}: Props) {
  const feedback = useFeedback();
  const [draft, setDraft] = useState<MeetingPatternDraft>({
    lectureSessionsPerWeek: 1,
    lectureMinutesPerSession: 60,
    labSessionsPerWeek: 1,
    labMinutesPerSession: 180,
  });
  const [original, setOriginal] = useState<MeetingPatternDraft>({
    lectureSessionsPerWeek: 1,
    lectureMinutesPerSession: 60,
    labSessionsPerWeek: 1,
    labMinutesPerSession: 180,
  });
  const [saving, setSaving] = useState(false);
  const [showErrors, setShowErrors] = useState(false);

  const hasLecture = Number(entry?.subject?.lectureUnits ?? 0) > 0;
  const hasLab = Number(entry?.subject?.labUnits ?? 0) > 0;
  const entryId = entry?.prospectusId;
  const lectureSessionsPerWeek = entry?.lectureSessionsPerWeek;
  const lectureMinutesPerSession = entry?.lectureMinutesPerSession;
  const labSessionsPerWeek = entry?.labSessionsPerWeek;
  const labMinutesPerSession = entry?.labMinutesPerSession;

  useEffect(() => {
    if (!open || !entryId) return;
    const loaded: MeetingPatternDraft = {
      lectureSessionsPerWeek,
      lectureMinutesPerSession,
      labSessionsPerWeek,
      labMinutesPerSession,
    };
    const normalized = normalizeMeetingPatternDraft(loaded, {
      lecture: hasLecture,
      lab: hasLab,
    });
    setDraft(normalized);
    setOriginal(normalized);
    setSaving(false);
    setShowErrors(validateMeetingPattern(normalized).length > 0);
  }, [
    open,
    entryId,
    lectureSessionsPerWeek,
    lectureMinutesPerSession,
    labSessionsPerWeek,
    labMinutesPerSession,
    hasLecture,
    hasLab,
  ]);

  if (!entry) return null;

  const errors = validateMeetingPattern(draft);
  const displayErrors = showErrors || errors.length > 0;
  const errorFor = (field: MeetingField) =>
    displayErrors
      ? errors.find((message) => message.startsWith(ERROR_PREFIX[field]))
      : undefined;

  const noPattern = !hasLecture && !hasLab;
  const lecHours = hasLecture
    ? (Number(draft.lectureSessionsPerWeek ?? 1) *
        Number(draft.lectureMinutesPerSession ?? 60)) /
      60
    : 0;
  const labHours = hasLab
    ? (Number(draft.labSessionsPerWeek ?? 1) *
        Number(draft.labMinutesPerSession ?? 180)) /
      60
    : 0;
  const totalHours = lecHours + labHours;

  const handleSave = async () => {
    setShowErrors(true);
    if (!canWrite || noPattern || saving || errors.length > 0) return;

    setSaving(true);
    try {
      await onSave(
        entry.prospectusId,
        buildMeetingPatternPatch(draft, original),
      );
      feedback.success('Meeting schedule updated.');
      onClose();
    } catch (err) {
      // No second toast system: all feedback goes through useFeedback().
      feedback.error(extractApiError(err, 'Failed to update meeting schedule'));
    } finally {
      setSaving(false);
    }
  };

  const code = entry.subject?.subjectCode ?? '—';
  const title = entry.subject?.title ?? 'Prospectus entry';
  const saveDisabled = !canWrite || noPattern || saving || errors.length > 0;
  const saveBlockedReason = !canWrite
    ? 'You do not have permission to edit this schedule.'
    : noPattern
      ? 'Set lecture or lab units before editing this schedule.'
      : errors.length > 0
        ? 'Fix the highlighted meeting-pattern values before saving.'
        : null;

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!saving) onClose();
      }}
      title="Edit meeting schedule"
      description={`${code} · ${title} — set weekly sessions and minutes per session.`}
      size="md"
      busy={saving}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-4 py-2 text-sm font-semibold text-on-surface-variant hover:bg-surface-container-high transition rounded-lg disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saveDisabled}
            className="px-5 py-2 text-sm font-semibold bg-primary text-on-primary hover:opacity-90 transition rounded-lg flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {saving && (
              <Icon name="progress_activity" size={14} className="animate-spin" />
            )}
            {saving ? 'Saving…' : 'Save schedule'}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {noPattern ? (
          <div className="rounded-lg p-3 text-xs bg-amber-50 text-amber-900 border border-amber-200 flex items-start gap-2">
            <Icon name="warning" size={15} className="shrink-0 mt-0.5" />
            <p>
              This subject has no lecture or lab units. Set them on the Subjects
              page before editing its meeting pattern.
            </p>
          </div>
        ) : (
          <div className="rounded-lg border border-primary/20 bg-primary/5 p-3 flex items-center gap-3">
            <Icon name="summarize" size={20} className="text-primary shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="text-xs text-on-surface-variant">Total weekly contact</p>
              <p className="text-lg font-bold text-primary font-mono">
                {totalHours.toFixed(1)} hours
              </p>
            </div>
          </div>
        )}

        {hasLecture && (
          <section className="rounded-lg border border-blue-500/20 bg-blue-500/5 p-3 space-y-3">
            <div className="flex items-center gap-1.5">
              <Icon name="meeting_room" size={15} className="text-blue-600" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-blue-600">
                Lecture
              </h3>
              <span className="ml-auto text-[10px] font-mono text-blue-600">
                {entry.subject?.lectureUnits ?? 0} units
              </span>
            </div>
            <SessionStepper
              label="Lecture sessions per week"
              value={draft.lectureSessionsPerWeek}
              min={MEETING_PATTERN_LIMITS.lecture.sessions.min}
              max={MEETING_PATTERN_LIMITS.lecture.sessions.max}
              error={errorFor('lectureSessionsPerWeek')}
              disabled={saving || !canWrite}
              onChange={(lectureSessionsPerWeek) =>
                setDraft((prev) => ({ ...prev, lectureSessionsPerWeek }))
              }
            />
            <DurationPicker
              label="Lecture minutes per session"
              value={draft.lectureMinutesPerSession}
              min={MEETING_PATTERN_LIMITS.lecture.minutes.min}
              max={MEETING_PATTERN_LIMITS.lecture.minutes.max}
              error={errorFor('lectureMinutesPerSession')}
              disabled={saving || !canWrite}
              onChange={(lectureMinutesPerSession) =>
                setDraft((prev) => ({ ...prev, lectureMinutesPerSession }))
              }
            />
          </section>
        )}

        {hasLab && (
          <section className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 space-y-3">
            <div className="flex items-center gap-1.5">
              <Icon name="science" size={15} className="text-amber-600" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-amber-600">
                Laboratory
              </h3>
              <span className="ml-auto text-[10px] font-mono text-amber-600">
                {entry.subject?.labUnits ?? 0} units
              </span>
            </div>
            <SessionStepper
              label="Laboratory sessions per week"
              value={draft.labSessionsPerWeek}
              min={MEETING_PATTERN_LIMITS.lab.sessions.min}
              max={MEETING_PATTERN_LIMITS.lab.sessions.max}
              error={errorFor('labSessionsPerWeek')}
              disabled={saving || !canWrite}
              onChange={(labSessionsPerWeek) =>
                setDraft((prev) => ({ ...prev, labSessionsPerWeek }))
              }
            />
            <DurationPicker
              label="Laboratory minutes per session"
              value={draft.labMinutesPerSession}
              min={MEETING_PATTERN_LIMITS.lab.minutes.min}
              max={MEETING_PATTERN_LIMITS.lab.minutes.max}
              error={errorFor('labMinutesPerSession')}
              disabled={saving || !canWrite}
              onChange={(labMinutesPerSession) =>
                setDraft((prev) => ({ ...prev, labMinutesPerSession }))
              }
            />
          </section>
        )}

        {displayErrors && errors.length > 0 && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-600 space-y-1">
            <p className="font-semibold flex items-center gap-1.5">
              <Icon name="warning" size={13} />
              Check these values before saving
            </p>
            <ul className="list-disc pl-5 space-y-0.5">
              {errors.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          </div>
        )}

        {saveDisabled && saveBlockedReason && !saving && (
          <p className="text-[11px] text-on-surface-variant flex items-start gap-1.5">
            <Icon name="info" size={13} className="shrink-0 mt-0.5" />
            {saveBlockedReason}
          </p>
        )}

        <p className="text-[11px] text-on-surface-variant flex items-start gap-1.5">
          <Icon name="info" size={13} className="shrink-0 mt-0.5" />
          Days and start/end times stay on timetable schedule rows.
        </p>
      </div>
    </Modal>
  );
}

function SessionStepper({
  label,
  value,
  min,
  max,
  error,
  disabled,
  onChange,
}: {
  label: string;
  value: number | null | undefined;
  min: number;
  max: number;
  error?: string;
  disabled: boolean;
  onChange: (next: number) => void;
}) {
  const current = Number(value);
  const shown = Number.isFinite(current) && current > 0 ? current : min;
  const clamp = (next: number) => Math.min(max, Math.max(min, next));

  return (
    <div className="space-y-1">
      <p className="text-xs font-semibold text-on-surface">{label}</p>
      <div className="flex items-center justify-between gap-3 rounded-lg border border-outline-variant bg-surface-container-low px-3 py-2">
        <span className="text-[11px] text-on-surface-variant">{min}–{max} per week</span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label={`Decrease ${label}`}
            disabled={disabled || shown <= min}
            onClick={() => onChange(clamp(shown - 1))}
            className="w-7 h-7 rounded border border-outline-variant text-sm disabled:opacity-40 disabled:cursor-not-allowed"
          >
            −
          </button>
          <span className="min-w-6 text-center font-mono text-sm font-bold">{shown}</span>
          <button
            type="button"
            aria-label={`Increase ${label}`}
            disabled={disabled || shown >= max}
            onClick={() => onChange(clamp(shown + 1))}
            className="w-7 h-7 rounded border border-outline-variant text-sm disabled:opacity-40 disabled:cursor-not-allowed"
          >
            +
          </button>
        </div>
      </div>
      {error && <p className="text-[11px] text-rose-600">{error}</p>}
    </div>
  );
}

function DurationPicker({
  label,
  value,
  min,
  max,
  error,
  disabled,
  onChange,
}: {
  label: string;
  value: number | null | undefined;
  min: number;
  max: number;
  error?: string;
  disabled: boolean;
  onChange: (next: number) => void;
}) {
  const options = minuteOptions(min, max);
  const current = Number(value);
  const hasCurrent = Number.isFinite(current);
  const selectOptions =
    hasCurrent && !options.includes(current)
      ? [current, ...options].sort((a, b) => a - b)
      : options;

  return (
    <div className="space-y-1">
      <p className="text-xs font-semibold text-on-surface">{label}</p>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={`${label} presets`}>
        {DURATION_PRESETS_MINUTES.filter(
          (minutes) => minutes >= min && minutes <= max,
        ).map((minutes) => (
          <button
            key={minutes}
            type="button"
            aria-pressed={value === minutes}
            disabled={disabled}
            onClick={() => onChange(minutes)}
            className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg border transition disabled:opacity-50 disabled:cursor-not-allowed ${
              value === minutes
                ? 'bg-primary text-on-primary border-primary'
                : 'bg-surface-container-lowest text-on-surface border-outline-variant hover:bg-surface-container-high'
            }`}
          >
            {formatDurationLabel(minutes)}
          </button>
        ))}
      </div>
      <label className="flex items-center gap-2 text-[11px] text-on-surface-variant">
        <span className="shrink-0">Exact minutes</span>
        <select
          aria-label={label}
          value={hasCurrent ? String(current) : ''}
          disabled={disabled}
          onChange={(e) => onChange(Number(e.target.value))}
          className="min-w-28 rounded-lg border border-outline-variant bg-surface-container-lowest px-2 py-1 text-[11px] text-on-surface disabled:opacity-50"
        >
          {!hasCurrent && <option value="">Select minutes</option>}
          {selectOptions.map((minutes) => (
            <option key={minutes} value={minutes}>
              {formatDurationLabel(minutes)}
            </option>
          ))}
        </select>
        <span className="text-on-surface-variant/80">30-min steps · {min}–{max}</span>
      </label>
      {error && <p className="text-[11px] text-rose-600">{error}</p>}
    </div>
  );
}
