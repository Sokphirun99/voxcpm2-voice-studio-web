import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProjectStore } from '../../server/projectStore.js';
import { UX_V3_PROJECT_SNAPSHOTS } from '../fixtures/uxV3ProjectSnapshots.js';

test('UX V3 preservation fixtures retain project identity, revisions, media links, takes, and export history after reopen', async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'voxcpm-ux-v3-projects-'));
  const projectsDir = path.join(tempDir, 'projects');

  try {
    const store = createProjectStore({ projectsDir });
    await store.init();

    for (const fixture of UX_V3_PROJECT_SNAPSHOTS) {
      await store.saveProject(fixture.id, fixture);
    }

    const reopenedStore = createProjectStore({ projectsDir });
    for (const fixture of UX_V3_PROJECT_SNAPSHOTS) {
      const project = await reopenedStore.getProject(fixture.id);
      assert.ok(project, `${fixture.type} project should reopen`);
      assert.equal(project.id, fixture.id);
      assert.equal(project.type, fixture.type);
      assert.equal(project.name, fixture.name);
      assert.equal(project.status, fixture.status);
      assert.equal(project.revision, fixture.revision);
      assert.equal(project.sourceLanguage, fixture.sourceLanguage);
      assert.equal(project.targetLanguage, fixture.targetLanguage);
      assert.equal(project.sourceAssetId, fixture.sourceAssetId ?? null);
      assert.deepEqual(project.settings, fixture.settings);
      assert.equal(project.segments.length, fixture.segments.length);
      const [segment] = project.segments;
      const [expectedSegment] = fixture.segments;
      assert.equal(segment.id, expectedSegment.id);
      assert.equal(segment.text, expectedSegment.text);
      assert.equal(segment.translatedText, expectedSegment.translatedText);
      assert.equal(segment.start, expectedSegment.start);
      assert.equal(segment.end, expectedSegment.end);
      assert.equal(segment.speakerId, expectedSegment.speakerId ?? null);
      assert.equal(segment.speakerName, expectedSegment.speakerName ?? null);
      assert.equal(segment.voiceId, expectedSegment.voiceId);
      assert.equal(segment.takes.length, expectedSegment.takes.length);
      const [take] = segment.takes;
      const [expectedTake] = expectedSegment.takes;
      assert.equal(take.id, expectedTake.id);
      assert.equal(take.audioAssetId, expectedTake.audioAssetId);
      assert.equal(take.duration, expectedTake.duration);
      assert.equal(take.isSelected, expectedTake.isSelected);
      assert.deepEqual(take.settings, expectedTake.settings);
      assert.equal(project.payload.preservationFixtureMarker, fixture.payload.preservationFixtureMarker);
      assert.equal(project.exportHistory[0].id, fixture.exportHistory[0].id);
      assert.equal(project.exportHistory[0].category, fixture.exportHistory[0].category);
      assert.equal(project.exportHistory[0].filename, fixture.exportHistory[0].filename);
      assert.equal(project.exportHistory[0].format, fixture.exportHistory[0].format);
    }
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});
