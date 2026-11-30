import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const targets = [
  './BottomSheet.tsx',
  '../../features/auth/LoginPage.tsx',
  '../../features/auth/components/SystemStatusBanner.tsx',
  '../../features/timetable/components/ScheduleDetailDrawer.tsx',
] as const;

const marker = 'overlay-backdrop-blur-xs';

// Only full-viewport scrim lines: className begins with fixed/absolute inset-0
// and carries a translucent background tint.
const scrimLines = (source: string): string[] =>
  source
    .split(/\r?\n/)
    .filter(
      (line) =>
        /className=\{?["'`](?:fixed|absolute) inset-0\b/.test(line) &&
        /bg-(?:black|slate-900|white)\//.test(line),
    );

const literalBlur = /(?:^|[\s"'`])backdrop-blur-/;

test('sheet and dialog scrims defer blur to the glass theme', () => {
  for (const relativePath of targets) {
    const source = readFileSync(new URL(relativePath, import.meta.url), 'utf8');
    const scrims = scrimLines(source);
    assert.equal(scrims.length, 1, `${relativePath} must have one scrim`);
    for (const line of scrims) {
      assert.ok(line.includes(marker), `${relativePath}: ${marker} missing from scrim: ${line}`);
      assert.doesNotMatch(line, literalBlur);
      assert.match(line, /bg-black\//);
      assert.match(line, /animate-backdrop-in/);
    }
  }
});

test('status banner renders GIF media in four positions', () => {
  const source = readFileSync(
    new URL('../../features/auth/components/SystemStatusBanner.tsx', import.meta.url),
    'utf8',
  );
  const mediaSource = readFileSync(
    new URL('../../features/auth/components/SystemStatusGif.tsx', import.meta.url),
    'utf8',
  );

  assert.match(source, /SEVERITY_THEMES/);
  assert.match(source, /TITLE_ANIMATION_CLASSES/);
  assert.match(source, /gifUrl/);
  assert.match(source, /SystemStatusGif/);
  assert.match(source, /titleAnimation/);
  assert.match(source, /gifPosition/);
  assert.match(source, /gifPosition === 'top'/);
  assert.match(source, /gifPosition === 'bottom'/);
  assert.match(source, /gifPosition === 'left'/);
  assert.match(source, /gifPosition === 'right'/);
  assert.match(source, /flex-col/);
  assert.match(source, /max-h-\[45vh\] overflow-y-auto/);
  assert.match(mediaSource, /onError/);
  assert.match(mediaSource, /gifFailed/);
});

test('status banner floats side GIFs outside the modal on large screens', () => {
  const source = readFileSync(
    new URL('../../features/auth/components/SystemStatusBanner.tsx', import.meta.url),
    'utf8',
  );

  assert.match(source, /outside/);
  assert.match(source, /hidden lg:block/);
  assert.match(source, /lg:hidden/);
  assert.match(source, /max-w-5xl/);
  assert.match(source, /lg:flex-row/);
  assert.match(source, /lg:flex-row-reverse/);
  assert.match(source, /\[&:empty\]:hidden/);
  assert.match(source, /role="alertdialog"/);
});

test('status GIF renderer sizes outside companions for side placements', () => {
  const mediaSource = readFileSync(
    new URL('../../features/auth/components/SystemStatusGif.tsx', import.meta.url),
    'utf8',
  );

  assert.match(mediaSource, /outside\?: boolean/);
  assert.match(mediaSource, /max-h-\[65vh\] lg:w-72 xl:w-96/);
  assert.match(mediaSource, /max-h-40 lg:w-40 xl:w-48/);
  assert.match(mediaSource, /gifFailed/);
});

test('status banner scrim is dark enough to separate the modal and GIF', () => {
  const source = readFileSync(
    new URL('../../features/auth/components/SystemStatusBanner.tsx', import.meta.url),
    'utf8',
  );

  assert.match(source, /bg-black\/90/);
  assert.doesNotMatch(source, /bg-black\/70/);
  assert.doesNotMatch(source, /bg-black\/40/);
});

test('status banner pins the close footer on short viewports', () => {
  const source = readFileSync(
    new URL('../../features/auth/components/SystemStatusBanner.tsx', import.meta.url),
    'utf8',
  );

  assert.match(
    source,
    /max-h-\[calc\(100dvh-2rem\)\] flex-col overflow-hidden rounded-xl/,
  );
  assert.match(
    source,
    /<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">\s*\{noticeBody\}\s*<\/div>/,
  );
});

test('status banner uses full-bleed bands and a rimmed outside GIF', () => {
  const source = readFileSync(
    new URL('../../features/auth/components/SystemStatusBanner.tsx', import.meta.url),
    'utf8',
  );

  assert.match(
    source,
    /<SystemStatusGif\s+url=\{gifUrl\}\s+title=\{title\}\s+position=\{gifPosition\}\s+fullWidth\s+rimClassName=\{theme\.rim\}\s+\/>/,
  );
  assert.match(
    source,
    /border-b border-slate-100 bg-slate-50 \[&:empty\]:hidden/,
  );
  assert.match(
    source,
    /border-t border-slate-100 bg-slate-50 \[&:empty\]:hidden/,
  );
  assert.match(source, /rimClassName=\{theme\.rim\}\s+outside/);
  assert.doesNotMatch(source, /border-b border-slate-100 bg-slate-50 p-2/);
});
