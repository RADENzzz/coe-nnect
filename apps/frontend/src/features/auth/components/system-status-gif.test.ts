import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const presentation = readFileSync(
  new URL('../../../lib/system-status-presentation.ts', import.meta.url),
  'utf8',
);

test('severity themes expose a colour-matched rim class', () => {
  assert.match(presentation, /rim: string;/);
  for (const colour of ['blue', 'emerald', 'amber', 'red', 'violet']) {
    assert.match(presentation, new RegExp(`rim: 'text-${colour}-500'`));
  }
});

const gif = readFileSync(
  new URL('./SystemStatusGif.tsx', import.meta.url),
  'utf8',
);

test('status GIF renderer supports full-width and rimmed media', () => {
  assert.match(gif, /fullWidth\?: boolean/);
  assert.match(gif, /rimClassName\?: string/);
  assert.match(gif, /status-gif-rim/);
  assert.match(gif, /w-full max-h-\[min\(14rem,25dvh\)\]/);
  assert.match(gif, /w-full max-h-\[min\(8rem,20dvh\)\]/);
  assert.match(gif, /object-contain/);
  assert.match(gif, /if \(!url \|\| gifFailed\) return null;/);
});

const css = readFileSync(
  new URL('../../../styles/globals.css', import.meta.url),
  'utf8',
);

test('status GIF rim is a masked animated highlight with reduced-motion fallback', () => {
  assert.match(css, /@property --status-gif-rim-angle/);
  assert.match(css, /@keyframes status-gif-rim/);
  assert.match(css, /\.status-gif-rim::after/);
  assert.match(css, /mask-composite: exclude/);
  assert.match(css, /currentColor/);
  assert.match(
    css,
    /\.status-gif-rim::after[\s\S]*?animation: none !important/,
  );
});

test('status GIF rim keeps a static highlight without @property support', () => {
  assert.match(css, /from var\(--status-gif-rim-angle, 0deg\)/);
  assert.doesNotMatch(css, /from var\(--status-gif-rim-angle\)/);
});
