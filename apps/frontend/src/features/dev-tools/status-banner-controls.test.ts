import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (name: string) =>
  readFileSync(new URL(name, import.meta.url), 'utf8');

const source = read('./DevToolsPage.tsx');
const api = read('../../api/system-status.api.ts');

test('dev tools labels the college secretary role correctly', () => {
  assert.match(source, /college_secretary:\s*\{/);
  assert.match(source, /label:\s*'Secretary'/);
  assert.match(source, /border-emerald-200/);
});

test('status card uses the shared severity and animation controls', () => {
  assert.match(source, /SEVERITY_OPTIONS/);
  assert.match(source, /GIF_POSITION_OPTIONS/);
  assert.match(source, /TITLE_ANIMATION_OPTIONS/);
  assert.match(source, /TITLE_ANIMATION_CLASSES/);
  assert.match(source, /SEVERITY_THEMES/);
  assert.match(source, /\[gifUrl,\s*setGifUrl\]/);
  assert.match(source, /\[gifPosition,\s*setGifPosition\]/);
  assert.match(source, /\[titleAnimation,\s*setTitleAnimation\]/);
  assert.match(source, /setGifUrl\(data\.gifUrl\)/);
  assert.match(source, /setGifPosition\(data\.gifPosition\)/);
  assert.match(source, /setTitleAnimation\(data\.titleAnimation\)/);
  assert.match(source, /gifUrl,/);
  assert.match(source, /gifPosition,\s*\n\s*titleAnimation,/);
  assert.match(source, /gifPosition=\{gifPosition\}/);
});

test('GIF upload uses the global feedback popup and a GIF-only picker', () => {
  assert.match(source, /uploadSystemStatusGif/);
  assert.match(source, /accept="image\/gif"/);
  assert.match(source, /feedback\.failed\(/);
  assert.match(source, /feedback\.success\(/);
  assert.doesNotMatch(source, /\bwindow\.confirm\(/);
  assert.doesNotMatch(source, /\balert\(/);
});

test('dev preview renders GIF media and the configured title animation', () => {
  assert.match(source, /<img/);
  assert.match(source, /TITLE_ANIMATION_CLASSES\[titleAnimation\]/);
  assert.match(source, /gifUrl=\{|gifUrl,/);
});

test('dev preview floats side GIFs outside the preview card', () => {
  assert.match(source, /outside/);
  assert.match(source, /hidden lg:block/);
  assert.match(source, /lg:hidden/);
  assert.match(source, /lg:flex-row-reverse/);
  assert.match(source, /\[&:empty\]:hidden/);
});

test('dev preview keeps full-bleed bands and a rimmed outside GIF', () => {
  assert.match(
    source,
    /position=\{gifPosition\}\s+compact\s+fullWidth\s+rimClassName=\{t\.rim\}/,
  );
  assert.match(
    source,
    /position=\{gifPosition\}\s+compact\s+rimClassName=\{t\.rim\}\s+outside/,
  );
  assert.match(source, /border-b border-slate-100 bg-slate-50 \[&:empty\]:hidden/);
  assert.doesNotMatch(source, /border-b border-slate-100 bg-slate-50 p-2/);
});

test('system status API reads and writes the GIF position', () => {
  assert.match(api, /gif_position/);
  assert.match(api, /gifPosition:\s*\(data\.gif_position \?\? 'top'\)/);
  assert.match(api, /gifPosition\?:\s*GifPosition/);
  assert.match(api, /titleAnimation:\s*'none',\s*gifPosition:\s*'top'/);
});
