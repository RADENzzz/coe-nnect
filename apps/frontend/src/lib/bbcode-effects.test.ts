import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (url: URL) => readFileSync(url, 'utf8');

const bbcodeSource = read(new URL('./bbcode.tsx', import.meta.url));
const editorSource = read(
  new URL('../components/ui/BbcodeEditor.tsx', import.meta.url),
);
const cssSource = read(new URL('../styles/globals.css', import.meta.url));

const EFFECTS = ['highlight', 'glow', 'float', 'sparkle'] as const;

test('BBCode allowlists styled effect tags without HTML injection', () => {
  const supported =
    bbcodeSource.match(
      /const SUPPORTED_TAGS = new Set\(\[([\s\S]*?)\]\)/,
    )?.[1] ?? '';

  for (const effect of EFFECTS) {
    assert.match(supported, new RegExp(`'${effect}'`), `${effect} must be allowed`);
    assert.match(
      bbcodeSource,
      new RegExp(`bbcode-${effect}`),
      `${effect} needs a rendered style class`,
    );
  }

  assert.doesNotMatch(bbcodeSource, /dangerouslySetInnerHTML/);
});

test('editor exposes effect buttons and keyboard shortcuts', () => {
  for (const effect of EFFECTS) {
    assert.match(
      editorSource,
      new RegExp(`\\[${effect}\\]…\\[\\/${effect}\\]`),
      `${effect} must appear in the toolbar hint`,
    );
  }

  assert.match(editorSource, /key === 'h'/);
  assert.match(editorSource, /key === 'e'/);
  assert.match(editorSource, /key === 'm' && event\.shiftKey/);
});

test('effect animations are compositor-friendly and respect reduced motion', () => {
  assert.match(cssSource, /@keyframes bbcode-glow/);
  assert.match(cssSource, /@keyframes bbcode-float/);
  assert.match(cssSource, /@keyframes bbcode-sparkle/);

  for (const effect of EFFECTS) {
    assert.match(cssSource, new RegExp(`\\.bbcode-${effect}\\b`));
  }

  assert.match(
    cssSource,
    /\.bbcode-highlight,[\s\S]*?\.bbcode-glow,[\s\S]*?\.bbcode-float,[\s\S]*?\.bbcode-sparkle,[\s\S]*?animation: none !important/,
  );
});
