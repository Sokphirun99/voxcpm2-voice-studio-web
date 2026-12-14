/**
 * @fileoverview Regression tests for the cleanStudio.css redesign layer (shell, Home, and TTS).
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('main.jsx loads cleanStudio.css after studio.css so redesign tokens and layout overrides win cleanly', async () => {
  const mainSource = await readFile(path.join(WEB_ROOT, 'src/main.jsx'), 'utf8');
  const baseIdx = mainSource.indexOf('./presentation/styles/studio.css');
  const cleanIdx = mainSource.indexOf('./presentation/styles/cleanStudio.css');

  assert.ok(baseIdx !== -1, 'main.jsx must import studio.css');
  assert.ok(cleanIdx !== -1, 'main.jsx must import cleanStudio.css');
  assert.ok(cleanIdx > baseIdx, 'cleanStudio.css must be imported after studio.css');
});

test('cleanStudio.css fixes Recent Projects row alignment, calm script focus ring, and mobile empty-dock layout', async () => {
  const css = await readFile(path.join(WEB_ROOT, 'src/presentation/styles/cleanStudio.css'), 'utf8');

  const recentRowMatch = css.match(/\.home-recent-project\s*\{([^}]+)\}/);
  assert.ok(recentRowMatch, 'cleanStudio.css must define .home-recent-project');
  assert.match(recentRowMatch[1], /width:\s*calc\(100%\s*\+\s*20px\)/, 'recent project rows must span full width');

  const scriptFocusMatch = css.match(/\.studio-page\s+#script:focus,\s*\.studio-page\s+#script:focus-visible\s*\{([^}]+)\}/);
  assert.ok(scriptFocusMatch, 'cleanStudio.css must define calm focus styling for #script');
  assert.match(scriptFocusMatch[1], /outline:\s*none/);
  assert.match(scriptFocusMatch[1], /box-shadow:\s*var\(--focus-ring\)/);

  const mobileSection = css.slice(css.indexOf('@media (max-width: 640px)'));
  assert.match(mobileSection, /\.studio-page\s+\.playback\[data-has-audio="false"\]\s*\{[^}]*min-height:\s*0/);
  assert.match(mobileSection, /\.tts-toolbar\s+\.toolbar-actions\s*\{[^}]*justify-content:\s*space-between/);
  assert.match(mobileSection, /\.studio-page\s+\.tts-toolbar\s+\.generate\s*\{[^}]*flex:\s*1\s+0\s+100%/);

  assert.match(css, /@media\s*\(width\s*>\s*1024px\)\s*\{[^}]*\.studio-window\s*\{[^}]*grid-template-columns:/);
  assert.match(css, /@media\s*\(width\s*>\s*860px\)\s*\{[^}]*\.home-lower-grid\s*\{[^}]*grid-template-columns:/);
});
