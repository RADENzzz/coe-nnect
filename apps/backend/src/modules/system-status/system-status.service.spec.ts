import { SystemStatusService } from './system-status.service';

function makeService(overrides: Record<string, unknown> = {}) {
  const row = {
    statusId: 1,
    enabled: true,
    severity: 'success',
    maintenanceMode: false,
    title: 'Scheduling is back',
    message: 'All queues are clear.',
    gifUrl: 'https://cdn.example.com/banners/restored.gif',
    titleAnimation: 'glow',
    suppressUntil: null,
    updatedBy: null,
    updatedAt: new Date('2026-11-29T12:00:00.000Z'),
    ...overrides,
  };
  const repo = {
    findOne: jest.fn().mockResolvedValue({ ...row }),
    save: jest.fn().mockImplementation(async (next) => ({
      ...next,
      updatedAt: new Date('2026-11-29T12:05:00.000Z'),
    })),
  };
  return { service: new SystemStatusService(repo as any), repo, row };
}

test('getPublic exposes success severity, GIF URL, and title animation', async () => {
  const { service } = makeService();

  const result = await service.getPublic();

  expect(result).toMatchObject({
    enabled: true,
    severity: 'success',
    title: 'Scheduling is back',
    gifUrl: 'https://cdn.example.com/banners/restored.gif',
    titleAnimation: 'glow',
    updatedAt: '2026-11-29T12:00:00.000Z',
  });
});

test('getPublic defaults a missing title animation to none', async () => {
  const { service } = makeService({ titleAnimation: null });

  const result = await service.getPublic();

  expect(result.titleAnimation).toBe('none');
  expect(result.gifUrl).toBe('https://cdn.example.com/banners/restored.gif');
});

test('update persists the GIF URL and title animation', async () => {
  const { service, repo } = makeService();

  const result = await service.update(
    {
      severity: 'success' as any,
      gifUrl: 'https://cdn.example.com/banners/new.gif',
      titleAnimation: 'float' as any,
    } as any,
    'dev-user',
  );

  expect(repo.save).toHaveBeenCalledWith(
    expect.objectContaining({
      severity: 'success',
      gifUrl: 'https://cdn.example.com/banners/new.gif',
      titleAnimation: 'float',
      updatedBy: 'dev-user',
    }),
  );
  expect(result).toMatchObject({
    severity: 'success',
    gifUrl: 'https://cdn.example.com/banners/new.gif',
    titleAnimation: 'float',
  });
});

test('update clears the GIF URL when null is passed', async () => {
  const { service, repo } = makeService();

  const result = await service.update({ gifUrl: null } as any, 'dev-user');

  expect(repo.save).toHaveBeenCalledWith(
    expect.objectContaining({ gifUrl: null }),
  );
  expect(result.gifUrl).toBeNull();
});

test('getPublic and update carry the GIF position', async () => {
  const { service, repo } = makeService({ gifPosition: 'left' });

  const current = await service.getPublic();
  expect(current.gifPosition).toBe('left');

  await service.update(
    { gifPosition: 'right' as any } as any,
    'dev-user',
  );
  expect(repo.save).toHaveBeenCalledWith(
    expect.objectContaining({ gifPosition: 'right' }),
  );
});

test('getPublic defaults a missing GIF position to top', async () => {
  const { service } = makeService({ gifPosition: null });

  const result = await service.getPublic();

  expect(result.gifPosition).toBe('top');
});
