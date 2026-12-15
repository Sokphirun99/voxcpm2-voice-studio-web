import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SUBTITLE_STYLE_PRESET_CATEGORIES,
  SUBTITLE_STYLE_PRESETS,
  resolveSubtitleStylePresetId,
} from '../../src/domain/subtitleStylePresets.js';

test('subtitle style presets have unique IDs, valid categories, and renderer-supported fields', () => {
  const ids = SUBTITLE_STYLE_PRESETS.map(preset => preset.id);
  const categoryIds = SUBTITLE_STYLE_PRESET_CATEGORIES.filter(category => category.id !== 'all').map(category => category.id);
  const allowedStyleFields = ['backgroundStyle', 'fontScale', 'position'];

  assert.equal(new Set(ids).size, ids.length);
  assert.equal(SUBTITLE_STYLE_PRESETS.length, 12);
  for (const preset of SUBTITLE_STYLE_PRESETS) {
    assert.ok(preset.name);
    assert.ok(preset.description);
    assert.ok(categoryIds.includes(preset.category));
    assert.deepEqual(Object.keys(preset.style).sort(), allowedStyleFields);
    assert.ok(['bottom', 'middle', 'top'].includes(preset.style.position));
    assert.ok(['small', 'medium', 'large'].includes(preset.style.fontScale));
    assert.ok(['box', 'outline', 'clean'].includes(preset.style.backgroundStyle));
  }
});

test('resolveSubtitleStylePresetId finds an exact look and returns null for custom values', () => {
  assert.equal(resolveSubtitleStylePresetId({
    position: 'bottom',
    fontScale: 'medium',
    backgroundStyle: 'box',
  }), 'classic-box');
  assert.equal(resolveSubtitleStylePresetId({
    position: 'bottom',
    fontScale: 'small',
    backgroundStyle: 'box',
  }), null);
  assert.equal(resolveSubtitleStylePresetId(null), null);
});
