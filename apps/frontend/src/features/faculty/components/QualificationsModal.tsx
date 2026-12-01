import { useState, useMemo, useEffect, useCallback } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  fetchFacultyQualifications,
  removeFacultyQualification,
  removeFacultyQualificationsBulk,
  type FacultyQualification,
} from '../../../api/faculty-qualifications.api';
import { fetchSubjects } from '../../../api/subjects.api';
import { fetchProspectus } from '../../../api/prospectus.api';
import { useSemesterTypes } from '../../../hooks/use-semester-types';
import {
  buildQualificationSubjectViews,
  getQualificationFilterOptions,
  qualificationSubjectMatches,
  type QualificationFilters,
  type QualificationMapping,
} from '../utils/qualification-subjects';
import {
  addFacultyQualificationsBulkChunked,
  BulkAddChunkError,
  mergeBulkAddResult,
} from '../utils/add-qualifications-bulk';
import type { FacultyRecord } from '../../../api/faculty.api';
import Icon from '../../../components/ui/Icon';
import { useFeedback } from '../../../components/ui/FeedbackToast';
import Modal from '../../../components/ui/Modal';
import { extractApiError } from '../../../lib/api-error';
import ResponsiveTable, {
  type Column,
} from '../../../components/ui/ResponsiveTable';
import StatusBadge from '../../../components/ui/StatusBadge';
import type { RowAction } from '../../../components/ui/RowActionMenu';

interface Props {
  open: boolean;
  onClose: () => void;
  faculty: FacultyRecord | null;
  readOnly?: boolean;
}

const EMPTY_FILTERS: QualificationFilters = {
  programId: '',
  yearLevel: '',
  semester: '',
};

function formatMapping(
  mapping: QualificationMapping,
  isElective: boolean,
): string {
  const parts: string[] = [];
  if (mapping.programLabel) parts.push(mapping.programLabel);
  else if (isElective) parts.push('Elective');
  if (mapping.yearLevel != null) parts.push(`Y${mapping.yearLevel}`);
  if (mapping.semester) parts.push(mapping.semester);
  return parts.join(' · ') || 'Not mapped';
}

export default function QualificationsModal({ open, onClose, faculty, readOnly = false }: Props) {
  const qc = useQueryClient();
  const feedback = useFeedback();
  const [filters, setFilters] = useState<QualificationFilters>(EMPTY_FILTERS);
  const [search, setSearch] = useState('');
  const [selectedSubjectIds, setSelectedSubjectIds] = useState<Set<string>>(
    new Set(),
  );
  const [removeTarget, setRemoveTarget] = useState<FacultyQualification | null>(
    null,
  );
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);

  const { activeTypes, labelFor } = useSemesterTypes();

  useEffect(() => {
    setFilters(EMPTY_FILTERS);
    setSearch('');
    setSelectedSubjectIds(new Set());
    setSelectedKeys(new Set());
    setBulkConfirmOpen(false);
    setRemoveTarget(null);
  }, [faculty?.facultyId, open]);

  const qualsKey = useMemo(
    () => ['faculty-qualifications', faculty?.facultyId] as const,
    [faculty?.facultyId],
  );

  const { data: quals = [], isLoading } = useQuery({
    queryKey: qualsKey,
    queryFn: () => fetchFacultyQualifications(faculty!.facultyId),
    enabled: open && !!faculty,
  });

  const { data: subjects = [] } = useQuery({
    queryKey: ['subjects', { includeInactive: false }],
    queryFn: () => fetchSubjects(false),
    enabled: open,
  });

  const { data: prospectus = [] } = useQuery({
    queryKey: ['prospectus', 'all'],
    queryFn: fetchProspectus,
    enabled: open,
  });

  const invalidateRelated = useCallback(() => {
    qc.invalidateQueries({ queryKey: ['faculty-status-summary'] });
    qc.invalidateQueries({ queryKey: ['faculty'] });
  }, [qc]);

  // ── bulk add (optimistic) ──
  const bulkAddMutation = useMutation({
    mutationFn: (subjectIds: string[]) =>
      addFacultyQualificationsBulkChunked(faculty!.facultyId, subjectIds),
    onMutate: async (subjectIds) => {
      await qc.cancelQueries({ queryKey: qualsKey });
      const previous = qc.getQueryData<FacultyQualification[]>(qualsKey) ?? [];
      const tempIds = new Set<string>();
      const temps = subjectIds.map((subjectId, index) => {
        const qualId = `temp-${Date.now()}-${index}`;
        tempIds.add(qualId);
        const view = views.find(
          (item) => String(item.subject.subjectId) === String(subjectId),
        );
        return {
          qualId,
          facultyId: faculty!.facultyId,
          subjectId: String(subjectId),
          sourceSystem: null,
          subject: view?.subject,
        } as FacultyQualification;
      });
      qc.setQueryData<FacultyQualification[]>(qualsKey, [
        ...previous,
        ...temps,
      ]);
      return { previous, tempIds };
    },
    onSuccess: (result, _subjectIds, ctx) => {
      qc.setQueryData<FacultyQualification[]>(qualsKey, (old) =>
        mergeBulkAddResult(old ?? [], ctx?.tempIds ?? new Set(), result.qualifications),
      );
      qc.invalidateQueries({ queryKey: qualsKey });
      invalidateRelated();
      setSelectedSubjectIds(new Set());
      feedback.success(
        result.added
          ? `${result.added} qualifications added.`
          : 'No new qualifications to add.',
      );
    },
    onError: (err, _subjectIds, ctx) => {
      if (ctx) qc.setQueryData(qualsKey, ctx.previous ?? []);
      const partial = err instanceof BulkAddChunkError ? err.partial : null;
      if (partial && partial.qualifications.length > 0) {
        qc.setQueryData<FacultyQualification[]>(qualsKey, (old) =>
          mergeBulkAddResult(
            old ?? [],
            ctx?.tempIds ?? new Set(),
            partial.qualifications,
          ),
        );
        qc.invalidateQueries({ queryKey: qualsKey });
        invalidateRelated();
      }
      const reason = err instanceof BulkAddChunkError ? err.cause : err;
      const message = extractApiError(reason, 'Failed to add qualifications');
      feedback.failed(
        partial && partial.added > 0
          ? `${message} ${partial.added} qualification${partial.added === 1 ? '' : 's'} were saved before the failure.`
          : message,
      );
    },
  });

  // ── remove (optimistic) ──
  const removeMutation = useMutation({
    mutationFn: (qualId: string) =>
      removeFacultyQualification(faculty!.facultyId, qualId),
    onMutate: async (qualId) => {
      await qc.cancelQueries({ queryKey: qualsKey });
      const previous = qc.getQueryData<FacultyQualification[]>(qualsKey);
      qc.setQueryData<FacultyQualification[]>(qualsKey, (old) =>
        (old ?? []).filter((q) => String(q.qualId) !== String(qualId)),
      );
      return { previous };
    },
    onSuccess: () => {
      invalidateRelated();
      setRemoveTarget(null);
      feedback.success('Qualification removed.');
    },
    onError: (err, _qualId, ctx) => {
      if (ctx?.previous) qc.setQueryData(qualsKey, ctx.previous);
      feedback.failed(extractApiError(err, 'Failed to remove'));
    },
  });

  // ── bulk remove (optimistic) ──
  const bulkRemoveMutation = useMutation({
    mutationFn: (qualIds: string[]) =>
      removeFacultyQualificationsBulk(faculty!.facultyId, qualIds),
    onMutate: async (qualIds) => {
      await qc.cancelQueries({ queryKey: qualsKey });
      const previous = qc.getQueryData<FacultyQualification[]>(qualsKey);
      const set = new Set(qualIds.map(String));
      qc.setQueryData<FacultyQualification[]>(qualsKey, (old) =>
        (old ?? []).filter((q) => !set.has(String(q.qualId))),
      );
      return { previous };
    },
    onSuccess: () => {
      invalidateRelated();
      setSelectedKeys(new Set());
      setBulkConfirmOpen(false);
      feedback.success('Qualifications removed.');
    },
    onError: (err, _qualIds, ctx) => {
      if (ctx?.previous) qc.setQueryData(qualsKey, ctx.previous);
      setBulkConfirmOpen(false);
      feedback.failed(extractApiError(err, 'Failed to remove'));
    },
  });

  const views = useMemo(
    () => buildQualificationSubjectViews(subjects, prospectus),
    [subjects, prospectus],
  );
  const filterOptions = useMemo(
    () => getQualificationFilterOptions(views),
    [views],
  );
  const qualifiedSubjectIds = useMemo(
    () => new Set(quals.map((q) => String(q.subjectId))),
    [quals],
  );

  const termOptions = useMemo(() => {
    const codes = new Set([
      ...activeTypes.map((type) => type.code),
      ...filterOptions.semesters,
    ]);
    return [...codes];
  }, [activeTypes, filterOptions.semesters]);

  const availableViews = useMemo(
    () =>
      views.filter(
        (view) => !qualifiedSubjectIds.has(String(view.subject.subjectId)),
      ),
    [views, qualifiedSubjectIds],
  );

  const displayedViews = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return availableViews;
    return availableViews.filter(
      (view) =>
        view.subject.subjectCode.toLowerCase().includes(query) ||
        view.subject.title.toLowerCase().includes(query),
    );
  }, [availableViews, search]);

  const matchingViews = useMemo(
    () =>
      displayedViews.filter((view) =>
        qualificationSubjectMatches(view, filters, qualifiedSubjectIds),
      ),
    [displayedViews, filters, qualifiedSubjectIds],
  );
  const matchingSubjectIds = useMemo(
    () => matchingViews.map((view) => String(view.subject.subjectId)),
    [matchingViews],
  );
  const notMappedCount = displayedViews.filter(
    (view) => view.mappings.length === 0,
  ).length;

  const allMatchingSelected =
    matchingSubjectIds.length > 0 &&
    matchingSubjectIds.every((id) => selectedSubjectIds.has(id));

  useEffect(() => {
    setSelectedSubjectIds((prev) => {
      const valid = new Set(
        availableViews.map((view) => String(view.subject.subjectId)),
      );
      const next = new Set([...prev].filter((id) => valid.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [availableViews]);

  const toggleSelectedSubject = useCallback((subjectId: string) => {
    setSelectedSubjectIds((prev) => {
      const next = new Set(prev);
      if (next.has(subjectId)) next.delete(subjectId);
      else next.add(subjectId);
      return next;
    });
  }, []);

  const toggleAllMatching = useCallback(() => {
    setSelectedSubjectIds((prev) => {
      const next = new Set(prev);
      for (const id of matchingSubjectIds) {
        if (allMatchingSelected) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  }, [allMatchingSelected, matchingSubjectIds]);

  const clearFilters = useCallback(() => {
    setFilters(EMPTY_FILTERS);
    setSearch('');
  }, []);

  const sortedQuals = useMemo(
    () =>
      [...quals].sort((a, b) =>
        (a.subject?.subjectCode ?? '').localeCompare(
          b.subject?.subjectCode ?? '',
        ),
      ),
    [quals],
  );

  useEffect(() => {
    setSelectedKeys((prev) => {
      if (prev.size === 0) return prev;
      const valid = new Set(quals.map((q) => String(q.qualId)));
      const next = new Set([...prev].filter((k) => valid.has(k)));
      return next.size === prev.size ? prev : next;
    });
  }, [quals]);

  const toggleRow = useCallback((qualId: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(qualId)) next.delete(qualId);
      else next.add(qualId);
      return next;
    });
  }, []);

  const allSelected =
    sortedQuals.length > 0 &&
    sortedQuals.every((q) => selectedKeys.has(String(q.qualId)));

  const toggleSelectAll = useCallback(() => {
    setSelectedKeys(
      allSelected
        ? new Set()
        : new Set(sortedQuals.map((q) => String(q.qualId))),
    );
  }, [allSelected, sortedQuals]);

  const selectedQuals = useMemo(
    () => sortedQuals.filter((q) => selectedKeys.has(String(q.qualId))),
    [sortedQuals, selectedKeys],
  );
  const selectedCount = selectedQuals.length;

  const columns: Column<FacultyQualification>[] = [
    {
      key: 'code',
      header: 'Code',
      cardVariant: 'title',
      cellClassName: 'font-mono text-xs text-primary font-bold',
      render: (q) => q.subject?.subjectCode ?? '—',
    },
    {
      key: 'title',
      header: 'Title',
      cardVariant: 'subtitle',
      cellClassName: 'text-on-surface',
      render: (q) => q.subject?.title ?? '—',
    },
    {
      key: 'units',
      header: 'Units',
      cardVariant: 'mono',
      cellClassName: 'text-on-surface-variant font-mono text-xs',
      render: (q) =>
        q.subject
          ? `${Number(q.subject.lectureUnits)}L + ${Number(q.subject.labUnits)}Lab`
          : '—',
    },
    {
      key: 'source',
      header: 'Source',
      cardVariant: 'badge',
      render: (q) => (
        <StatusBadge tone={q.sourceSystem ? 'info' : 'neutral'}>
          {q.sourceSystem ?? 'Manual'}
        </StatusBadge>
      ),
    },
    {
      key: 'actions',
      header: '',
      cardVariant: 'actions',
      render: () => null,
    },
  ];

  const getActions = (q: FacultyQualification): RowAction[] =>
    readOnly
      ? []
      : [
          {
            label: 'Remove',
            icon: 'delete',
            danger: true,
            onClick: () => setRemoveTarget(q),
          },
        ];

  return (
    <>
      <Modal
        open={open && !!faculty}
        onClose={onClose}
        title="Subject Qualifications"
        description={
          faculty ? `${faculty.lastName}, ${faculty.firstName}${readOnly ? ' (view only)' : ''}` : undefined
        }
        size="xl"
        footer={
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 transition rounded-lg active:scale-[0.98]"
          >
            Close
          </button>
        }
      >
        <div className="space-y-4">
          <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-900 flex items-start gap-2">
            <Icon name="info" size={16} className="shrink-0 mt-0.5" />
            <div>
              {quals.length === 0 ? (
                <>
                  <strong>No qualifications configured.</strong> Rule F-5 is
                  currently not enforced for this faculty member — they can be
                  scheduled for any subject. Add at least one qualification to
                  enable the restriction.
                </>
              ) : (
                <>
                  <strong>
                    {quals.length} qualification{quals.length === 1 ? '' : 's'}{' '}
                    on file.
                  </strong>{' '}
                  Rule F-5 restricts this faculty member to only the subjects
                  listed below.
                </>
              )}
            </div>
          </div>

          <div className={readOnly ? 'grid grid-cols-1 gap-4' : 'grid grid-cols-1 md:grid-cols-2 gap-4'}>
            {/* Left pane — catalog-first picker */}
            {!readOnly && <section className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3 className="text-xs font-semibold text-slate-600 uppercase tracking-wider">
                    Available subjects
                  </h3>
                  <span className="text-[10px] font-bold px-2 py-0.5 bg-primary/10 text-primary rounded-full">
                    {displayedViews.length}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={clearFilters}
                  className="text-xs font-semibold text-primary hover:underline"
                >
                  Clear filters
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="sm:col-span-2 relative">
                  <Icon
                    name="search"
                    size={16}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                  />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search by code or title"
                    aria-label="Search subjects"
                    className="w-full bg-white border border-slate-200 rounded-lg pl-9 pr-3 py-2 text-sm focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/10"
                  />
                </div>
                <select
                  value={filters.programId}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, programId: e.target.value }))
                  }
                  aria-label="Program filter"
                  className="bg-white border border-slate-200 rounded-lg px-2 py-2 text-xs focus:outline-none focus:border-primary"
                >
                  <option value="">Any program</option>
                  {filterOptions.programs.map((program) => (
                    <option key={program.id} value={program.id}>
                      {program.label}
                    </option>
                  ))}
                </select>
                <select
                  value={filters.yearLevel}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, yearLevel: e.target.value }))
                  }
                  aria-label="Year level filter"
                  className="bg-white border border-slate-200 rounded-lg px-2 py-2 text-xs focus:outline-none focus:border-primary"
                >
                  <option value="">Any year</option>
                  {filterOptions.years.map((year) => (
                    <option key={year} value={String(year)}>
                      Year {year}
                    </option>
                  ))}
                </select>
                <select
                  value={filters.semester}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, semester: e.target.value }))
                  }
                  aria-label="Term filter"
                  className="bg-white border border-slate-200 rounded-lg px-2 py-2 text-xs focus:outline-none focus:border-primary sm:col-span-2"
                >
                  <option value="">Any term</option>
                  {termOptions.map((code) => (
                    <option key={code} value={code}>
                      {labelFor(code)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                <span>
                  {matchingViews.length} matching · {notMappedCount} not mapped
                </span>
                {matchingSubjectIds.length > 0 && (
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allMatchingSelected}
                      onChange={toggleAllMatching}
                      aria-label="Select all matching subjects"
                      className="accent-primary"
                    />
                    Select matching
                  </label>
                )}
              </div>

              <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
                {displayedViews.length === 0 ? (
                  <p className="px-3 py-4 text-xs text-slate-500 text-center">
                    No available subjects match this search.
                  </p>
                ) : (
                  displayedViews.map((view) => {
                    const subjectId = String(view.subject.subjectId);
                    return (
                      <label
                        key={subjectId}
                        className="flex items-start gap-2 px-3 py-2 cursor-pointer hover:bg-primary/5"
                      >
                        <input
                          type="checkbox"
                          checked={selectedSubjectIds.has(subjectId)}
                          onChange={() => toggleSelectedSubject(subjectId)}
                          aria-label={`Select ${view.subject.subjectCode}`}
                          className="mt-0.5 accent-primary"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2">
                            <span className="font-mono text-xs font-bold text-primary shrink-0">
                              {view.subject.subjectCode}
                            </span>
                            <span className="text-sm text-slate-800 truncate">
                              {view.subject.title}
                            </span>
                          </span>
                          <span className="mt-1 flex flex-wrap gap-1">
                            {view.mappings.length === 0 ? (
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">
                                Not mapped
                              </span>
                            ) : (
                              view.mappings.slice(0, 3).map((mapping, index) => (
                                <span
                                  key={`${subjectId}-${index}`}
                                  className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-primary/10 text-primary"
                                >
                                  {formatMapping(
                                    mapping,
                                    view.subject.isElective,
                                  )}
                                </span>
                              ))
                            )}
                          </span>
                        </span>
                        <span className="text-[10px] text-slate-400 shrink-0">
                          {Number(view.subject.lectureUnits)}L +{' '}
                          {Number(view.subject.labUnits)}Lab
                        </span>
                      </label>
                    );
                  })
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() =>
                    bulkAddMutation.mutate([...selectedSubjectIds])
                  }
                  disabled={
                    selectedSubjectIds.size === 0 || bulkAddMutation.isPending
                  }
                  className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 transition disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Add selected ({selectedSubjectIds.size})
                </button>
                <button
                  type="button"
                  onClick={() => bulkAddMutation.mutate(matchingSubjectIds)}
                  disabled={
                    matchingSubjectIds.length === 0 || bulkAddMutation.isPending
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-primary text-on-primary text-xs font-semibold hover:opacity-90 transition active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100"
                >
                  <Icon name="add" size={15} />
                  Add all matching ({matchingSubjectIds.length})
                </button>
              </div>
            </section>}

            {/* Right pane — current qualifications */}
            <section className="rounded-xl border border-slate-200 bg-white p-3 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3 className="text-xs font-semibold text-slate-600 uppercase tracking-wider">
                    Qualified subjects
                  </h3>
                  <span className="text-[10px] font-bold px-2 py-0.5 bg-primary/10 text-primary rounded-full">
                    {quals.length}
                  </span>
                </div>
                {!readOnly && quals.length > 0 && (
                  <button
                    type="button"
                    onClick={toggleSelectAll}
                    className="text-xs font-semibold text-primary hover:underline"
                  >
                    {allSelected ? 'Clear selection' : 'Select all'}
                  </button>
                )}
              </div>

              {!readOnly && selectedCount > 0 && (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2">
                  <p className="text-xs font-semibold text-red-800">
                    {selectedCount} selected
                  </p>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectedKeys(new Set())}
                      className="px-2.5 py-1.5 text-xs font-semibold text-slate-600 rounded-md hover:bg-white transition active:scale-[0.98]"
                    >
                      Clear
                    </button>
                    <button
                      type="button"
                      onClick={() => setBulkConfirmOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-red-600 text-white rounded-md hover:bg-red-700 transition active:scale-[0.98]"
                    >
                      <Icon name="delete" size={14} />
                      Remove selected ({selectedCount})
                    </button>
                  </div>
                </div>
              )}

              <ResponsiveTable
                columns={columns}
                rows={sortedQuals}
                rowKey={(q) => q.qualId}
                rowTitle={(q) => q.subject?.subjectCode ?? 'Qualification'}
                rowSubtitle={(q) => q.subject?.title ?? ''}
                isLoading={isLoading}
                hasSourceRows={quals.length > 0}
                emptyMessage={readOnly ? 'No qualifications on file.' : 'No qualifications yet. Add subjects from the left pane to restrict this faculty to specific subjects.'}
                noMatchMessage="No qualifications match your filters."
                getActions={readOnly ? undefined : getActions}
                selectable={!readOnly}
                selectedKeys={readOnly ? undefined : selectedKeys}
                onSelectionChange={readOnly ? undefined : setSelectedKeys}
                onRowClick={readOnly ? undefined : (q) => toggleRow(String(q.qualId))}
              />
            </section>
          </div>
        </div>
      </Modal>

      {/* Remove confirmation */}
      <Modal
        open={!!removeTarget}
        onClose={() => setRemoveTarget(null)}
        title="Remove qualification?"
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setRemoveTarget(null)}
              className="px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 transition rounded-lg active:scale-[0.98]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                if (!removeTarget) return;
                const id = removeTarget.qualId;
                setRemoveTarget(null);
                removeMutation.mutate(id);
              }}
              className="px-4 py-2 text-sm font-semibold bg-red-600 text-white hover:bg-red-700 transition rounded-lg flex items-center gap-2 active:scale-[0.98]"
            >
              Remove
            </button>
          </>
        }
      >
        <p className="text-sm text-slate-600">
          Remove <strong>"{removeTarget?.subject?.subjectCode}"</strong> from
          this faculty's qualifications? This cannot be undone.
        </p>
        {quals.length <= 1 && (
          <p className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            <Icon name="warning" size={14} className="shrink-0 mt-0.5" />
            <span>
              Removing every qualification means rule F-5 is no longer enforced
              for this faculty member — they can be scheduled for any subject.
            </span>
          </p>
        )}
      </Modal>

      {/* Batch remove confirmation */}
      <Modal
        open={bulkConfirmOpen}
        onClose={() => setBulkConfirmOpen(false)}
        title="Remove qualifications?"
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setBulkConfirmOpen(false)}
              className="px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 transition rounded-lg active:scale-[0.98]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                const ids = selectedQuals.map((q) => String(q.qualId));
                setBulkConfirmOpen(false);
                bulkRemoveMutation.mutate(ids);
              }}
              disabled={selectedCount === 0}
              className="px-4 py-2 text-sm font-semibold bg-red-600 text-white hover:bg-red-700 transition disabled:opacity-50 rounded-lg flex items-center gap-2 active:scale-[0.98]"
            >
              Remove {selectedCount}
            </button>
          </>
        }
      >
        <p className="text-sm text-slate-600">
          Remove <strong>{selectedCount}</strong> qualification
          {selectedCount === 1 ? '' : 's'} from{' '}
          <strong>
            {faculty
              ? `${faculty.lastName}, ${faculty.firstName}`
              : 'this faculty'}
          </strong>
          ? This cannot be undone.
        </p>

        <div className="mt-3 max-h-44 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2">
          <ul className="space-y-1">
            {selectedQuals.map((q) => (
              <li key={q.qualId} className="flex items-baseline gap-2 text-xs">
                <span className="font-mono font-bold text-primary shrink-0">
                  {q.subject?.subjectCode ?? '—'}
                </span>
                <span className="text-slate-600 truncate">
                  {q.subject?.title ?? ''}
                </span>
              </li>
            ))}
          </ul>
        </div>

        {selectedCount >= quals.length && (
          <p className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            <Icon name="warning" size={14} className="shrink-0 mt-0.5" />
            <span>
              Removing every qualification means rule F-5 is no longer enforced
              for this faculty member — they can be scheduled for any subject.
            </span>
          </p>
        )}
      </Modal>
    </>
  );
}
