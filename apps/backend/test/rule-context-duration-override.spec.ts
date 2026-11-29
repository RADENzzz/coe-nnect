import 'reflect-metadata';

import {
  createRuleContextCache,
  RuleContextBuilder,
} from '../src/modules/scheduling/services/rule-context.builder';

type QueryResult = { data: any; error: any };

interface MockOptions {
  programRows?: any[];
  prospectusRows?: any[];
  scheduleRows?: any[];
}

function makeQuery(result: QueryResult) {
  const q: any = {
    select: jest.fn(() => q),
    eq: jest.fn(() => q),
    in: jest.fn(() => q),
    or: jest.fn(() => q),
    not: jest.fn(() => q),
    like: jest.fn(() => q),
    single: jest.fn(async () => result),
    maybeSingle: jest.fn(async () => result),
    then: (resolve: any, reject: any) =>
      Promise.resolve(result).then(resolve, reject),
  };
  return q;
}

function makeFilteringQuery(rows: any[]) {
  const filters: Array<{ op: string; args: any[] }> = [];

  const matchingRows = () => {
    let result = [...rows];
    for (const filter of filters) {
      const [column, value] = filter.args;
      if (filter.op === 'eq') {
        result = result.filter((row) =>
          value === true
            ? row?.[column] === true
            : String(row?.[column]) === String(value),
        );
      } else if (filter.op === 'in') {
        const values = Array.isArray(value)
          ? value
          : String(value ?? '')
              .replace(/^\(/, '')
              .replace(/\)$/, '')
              .split(',')
              .map((v) => v.trim())
              .filter(Boolean);
        result = result.filter((row) =>
          values.some((v) => String(v) === String(row?.[column])),
        );
      } else if (filter.op === 'not') {
        const excluded = String(filter.args[2] ?? '')
          .replace(/^\(/, '')
          .replace(/\)$/, '')
          .split(',')
          .map((v) => v.trim())
          .filter(Boolean);
        result = result.filter(
          (row) => !excluded.includes(String(row?.[column])),
        );
      }
    }
    return result;
  };

  const q: any = {
    select: jest.fn(() => q),
    eq: jest.fn((...args: any[]) => {
      filters.push({ op: 'eq', args });
      return q;
    }),
    in: jest.fn((...args: any[]) => {
      filters.push({ op: 'in', args });
      return q;
    }),
    or: jest.fn(() => q),
    not: jest.fn((...args: any[]) => {
      filters.push({ op: 'not', args });
      return q;
    }),
    like: jest.fn(() => q),
    single: jest.fn(async () => ({
      data: matchingRows()[0] ?? null,
      error: null,
    })),
    maybeSingle: jest.fn(async () => ({
      data: matchingRows()[0] ?? null,
      error: null,
    })),
    then: (resolve: any, reject: any) =>
      Promise.resolve({ data: matchingRows(), error: null }).then(
        resolve,
        reject,
      ),
  };
  return q;
}

function createSupabaseMock(options: MockOptions = {}) {
  const subjectRow = {
    subject_id: 'sub-1',
    subject_code: 'CS 101',
    title: 'Intro',
    total_units: 3,
    lecture_units: 3,
    lab_units: 0,
    required_room_type: 'lecture',
    dept_id: 'dept-1',
  };
  const programRows = options.programRows ?? [
    { program_id: 'prog-1', is_active: true },
  ];
  const prospectusRows = options.prospectusRows ?? [];
  const scheduleRows = options.scheduleRows ?? [];

  const calls: Array<{ table: string; op: string; args: any[] }> = [];

  const client = {
    from: jest.fn((table: string) => {
      calls.push({ table, op: 'from', args: [table] });
      if (table === 'subject') {
        return makeQuery({ data: subjectRow, error: null });
      }
      if (table === 'program') return makeFilteringQuery(programRows);
      if (table === 'prospectus') return makeFilteringQuery(prospectusRows);
      if (table === 'schedule') return makeFilteringQuery(scheduleRows);
      if (table === 'scheduling_setting') {
        return makeQuery({ data: [], error: null });
      }
      return makeQuery({ data: [], error: null });
    }),
  };

  return { client, calls };
}

function makeBuilder(client: any) {
  return new RuleContextBuilder({
    getAdminClient: () => client,
  } as any);
}

const baseInput = {
  termId: 'term-1',
  subjectId: 'sub-1',
  dayOfWeek: 'Monday',
  startTime: '08:00',
  endTime: '09:00',
  loadType: 'lecture',
};

describe('RuleContextBuilder resolved durations', () => {
  test('lecture override replaces lectureBlockMinutes on a cloned config', async () => {
    const { client } = createSupabaseMock();
    const builder = makeBuilder(client);
    const cache = createRuleContextCache();

    const context = await builder.build({
      ...baseInput,
      expectedDurationMinutes: 120,
      cache,
    } as any);

    expect(context.config.lectureBlockMinutes).toBe(120);
    expect(context.config.labSplitHours).toBe(3);
    expect((await cache.config!).lectureBlockMinutes).toBe(60);
  });

  test('lab override converts minutes to labSplitHours', async () => {
    const { client } = createSupabaseMock();
    const builder = makeBuilder(client);
    const cache = createRuleContextCache();

    const context = await builder.build({
      ...baseInput,
      loadType: 'laboratory',
      expectedDurationMinutes: 150,
      cache,
    } as any);

    expect(context.config.labSplitHours).toBe(2.5);
    expect(context.config.lectureBlockMinutes).toBe(60);
    expect((await cache.config!).labSplitHours).toBe(3);
  });

  test('no override leaves cached config untouched', async () => {
    const { client } = createSupabaseMock({
      programRows: [],
      prospectusRows: [],
      scheduleRows: [],
    });
    const builder = makeBuilder(client);
    const cache = createRuleContextCache();

    const context = await builder.build({ ...baseInput, cache } as any);

    expect(context.config.lectureBlockMinutes).toBe(60);
    expect(context.config.labSplitHours).toBe(3);
    expect((await cache.config!).lectureBlockMinutes).toBe(60);
    expect((await cache.config!).labSplitHours).toBe(3);
  });

  test('resolves lecture and lab minutes from active prospectus rows', async () => {
    const { client } = createSupabaseMock({
      programRows: [
        { program_id: 'prog-1', is_active: true },
        { program_id: 'prog-off', is_active: false },
      ],
      prospectusRows: [
        {
          prospectus_id: 'p-active',
          subject_id: 'sub-1',
          program_id: 'prog-1',
          year_level: 1,
          semester: '1st',
          is_active: true,
          lecture_minutes_per_session: 90,
          lab_minutes_per_session: 120,
        },
        {
          prospectus_id: 'p-inactive',
          subject_id: 'sub-1',
          program_id: 'prog-1',
          is_active: false,
          lecture_minutes_per_session: 240,
          lab_minutes_per_session: 300,
        },
        {
          prospectus_id: 'p-inactive-program',
          subject_id: 'sub-1',
          program_id: 'prog-off',
          is_active: true,
          lecture_minutes_per_session: 210,
          lab_minutes_per_session: 270,
        },
        {
          prospectus_id: 'p-other-subject',
          subject_id: 'sub-2',
          program_id: 'prog-1',
          is_active: true,
          lecture_minutes_per_session: 180,
          lab_minutes_per_session: 240,
        },
      ],
    });
    const builder = makeBuilder(client);
    const cache = createRuleContextCache();

    const lecture = await builder.build({ ...baseInput, cache } as any);
    const lab = await builder.build({
      ...baseInput,
      loadType: 'laboratory',
      cache,
    } as any);

    expect(lecture.config.lectureBlockMinutes).toBe(90);
    expect(lab.config.labSplitHours).toBe(2);
    expect((await cache.config!).lectureBlockMinutes).toBe(60);
    expect((await cache.config!).labSplitHours).toBe(3);
  });

  test('grandfathers edited blocks from their stored start and end times', async () => {
    const { client } = createSupabaseMock({
      programRows: [{ program_id: 'prog-1', is_active: true }],
      prospectusRows: [
        {
          prospectus_id: 'p-active',
          subject_id: 'sub-1',
          program_id: 'prog-1',
          is_active: true,
          lecture_minutes_per_session: 90,
          lab_minutes_per_session: 120,
        },
      ],
      scheduleRows: [
        {
          schedule_id: 'existing-lecture',
          start_time: '08:00',
          end_time: '10:30',
        },
        {
          schedule_id: 'existing-lab',
          start_time: '13:00',
          end_time: '15:00',
        },
      ],
    });
    const builder = makeBuilder(client);

    const lecture = await builder.build({
      ...baseInput,
      excludeScheduleId: 'existing-lecture',
    } as any);
    const lab = await builder.build({
      ...baseInput,
      loadType: 'laboratory',
      excludeScheduleId: 'existing-lab',
    } as any);

    expect(lecture.config.lectureBlockMinutes).toBe(150);
    expect(lab.config.labSplitHours).toBe(2);
  });

  test('explicit override wins over stored duration and prospectus minutes', async () => {
    const { client, calls } = createSupabaseMock({
      programRows: [{ program_id: 'prog-1', is_active: true }],
      prospectusRows: [
        {
          subject_id: 'sub-1',
          program_id: 'prog-1',
          is_active: true,
          lecture_minutes_per_session: 90,
        },
      ],
      scheduleRows: [
        {
          schedule_id: 'existing-1',
          start_time: '08:00',
          end_time: '10:30',
        },
      ],
    });
    const builder = makeBuilder(client);

    const context = await builder.build({
      ...baseInput,
      excludeScheduleId: 'existing-1',
      expectedDurationMinutes: 120,
    } as any);
    const fromCount = (table: string) =>
      calls.filter(
        (call) => call.op === 'from' && call.args[0] === table,
      ).length;

    expect(context.config.lectureBlockMinutes).toBe(120);
    expect(fromCount('prospectus')).toBe(0);
    // One schedule lookup remains: the normal existingSchedule load.
    expect(fromCount('schedule')).toBe(1);
  });

  test('invalid override is ignored in favor of prospectus minutes', async () => {
    const { client } = createSupabaseMock({
      programRows: [{ program_id: 'prog-1', is_active: true }],
      prospectusRows: [
        {
          subject_id: 'sub-1',
          program_id: 'prog-1',
          is_active: true,
          lecture_minutes_per_session: 90,
        },
      ],
    });
    const builder = makeBuilder(client);

    const context = await builder.build({
      ...baseInput,
      expectedDurationMinutes: 0,
    } as any);

    expect(context.config.lectureBlockMinutes).toBe(90);
  });
});
