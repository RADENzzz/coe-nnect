import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  STATUS_GIF_MAX_BYTES,
  buildStatusGifPath,
  isValidStatusGif,
  sanitizeStatusGifName,
} from './system-status-media.util.ts';

const read = (name: string) =>
  readFileSync(new URL(name, import.meta.url), 'utf8');

test('only GIFs within the storage limit are accepted', () => {
  assert.equal(isValidStatusGif({ type: 'image/gif', size: 1024 }), true);
  assert.equal(isValidStatusGif({ type: 'image/gif', size: STATUS_GIF_MAX_BYTES }), true);
  assert.equal(isValidStatusGif({ type: 'image/gif', size: STATUS_GIF_MAX_BYTES + 1 }), false);
  assert.equal(isValidStatusGif({ type: 'image/png', size: 1024 }), false);
});

test('GIF file names are sanitized and scoped to banners', () => {
  assert.equal(
    sanitizeStatusGifName('My Cute? banner.GIF'),
    'my-cute-banner.gif',
  );
  assert.equal(sanitizeStatusGifName('../secret.gif'), 'secret.gif');
  assert.equal(
    buildStatusGifPath('My Cute? banner.GIF', 1_700_000_000_000, 'abc123'),
    'banners/1700000000000-abc123-my-cute-banner.gif',
  );
});

test('system status API reads and writes the new media fields', () => {
  const source = read('./system-status.api.ts');
  assert.match(source, /gif_url/);
  assert.match(source, /title_animation/);
  assert.match(source, /gifUrl: string \| null/);
  assert.match(source, /titleAnimation: TitleAnimation/);
  assert.match(source, /titleAnimation\?: TitleAnimation/);
  assert.match(source, /gifUrl\?: string \| null/);
});

test('upload API uses the public bucket and signed-in client', () => {
  const source = read('./system-status-media.api.ts');
  assert.match(source, /system-status-media/);
  assert.match(source, /supabase\.storage/);
  assert.match(source, /\.from\(STATUS_MEDIA_BUCKET\)/);
  assert.match(source, /\.upload\(/);
  assert.match(source, /getPublicUrl\(/);
});
