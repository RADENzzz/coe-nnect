import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GIF_POSITION_OPTIONS,
  SEVERITY_OPTIONS,
  SEVERITY_THEMES,
  TITLE_ANIMATION_CLASSES,
  TITLE_ANIMATION_OPTIONS,
} from './system-status-presentation.ts';

test('severity options include a green success status', () => {
  const success = SEVERITY_OPTIONS.find((option) => option.value === 'success');
  assert.ok(success, 'success severity must be selectable');
  assert.equal(success.label, 'Success');
  assert.match(success.dot, /bg-(?:emerald|green)-500/);

  assert.deepEqual(
    SEVERITY_OPTIONS.map((option) => option.value),
    ['info', 'success', 'warning', 'critical', 'maintenance'],
  );
});

test('success theme uses a check icon and green treatment', () => {
  const theme = SEVERITY_THEMES.success;
  assert.equal(theme.iconName, 'check_circle');
  assert.match(theme.panel, /border-(?:emerald|green)-200/);
  assert.match(theme.pill, /bg-(?:emerald|green)-100/);
});

test('title animations are allowlisted and mapped to CSS classes', () => {
  assert.deepEqual(
    TITLE_ANIMATION_OPTIONS.map((option) => option.value),
    ['none', 'fade', 'float', 'pop', 'glow'],
  );
  assert.equal(TITLE_ANIMATION_CLASSES.none, '');
  for (const value of ['fade', 'float', 'pop', 'glow'] as const) {
    assert.equal(
      TITLE_ANIMATION_CLASSES[value],
      `animate-title-${value}`,
    );
  }
});

test('GIF positions are allowlisted with readable labels', () => {
  assert.deepEqual(
    GIF_POSITION_OPTIONS.map((option) => option.value),
    ['top', 'bottom', 'left', 'right'],
  );
  assert.deepEqual(
    GIF_POSITION_OPTIONS.map((option) => option.label),
    ['Top', 'Bottom', 'Left', 'Right'],
  );
});
