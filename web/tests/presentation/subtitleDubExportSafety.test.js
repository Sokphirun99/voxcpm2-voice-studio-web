import test from 'node:test';
import assert from 'node:assert/strict';
import { captureDubExportIdentity, createSubtitleDubExportAction, isDubExportIdentityCurrent } from '../../src/presentation/hooks/useSubtitleDubExport.js';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function createContext(exportDubbedVideo) {
  const context = {
    projectId: 'project-a',
    projectRevision: 1,
    hasRevisionConflict: false,
    jobId: 'media-job-a',
    sourceAssetId: 'asset-a',
    sourceMediaFingerprint: 'fingerprint-a',
    videoFile: { name: 'sample.mp4' },
    mediaDuration: 1,
    isAudioOnly: false,
    hasAudioStream: true,
    burnInSupported: true,
    segments: [{ id: 'cue-a', start: 0, end: 1, text: 'Hello' }],
    selectedIds: [],
    segmentClips: {},
    spillApprovals: {},
    speechUseTranslation: false,
    narrationScope: 'all',
    speakerVoiceMap: {},
    fallbackVoiceId: 'voice-a',
    dubAudioMode: 'original',
    dubSubtitleMode: 'none',
    dubMixSettings: { originalVolume: 1, dubVolume: 1, duckVolume: 0.15 },
    subtitleContext: { useTranslation: false, bilingual: false },
    sourceLanguage: 'en',
    audioLanguage: 'en',
    dubBusy: false,
    voiceBusy: false,
    abortRef: { current: null },
    exportControllerRef: { current: null },
    exportIdentityRef: { current: null },
    mountedRef: { current: true },
    downloads: [],
    history: [],
    statuses: [],
    mediaSubtitleGateway: { exportDubbedVideo },
    triggerFileDownload(blob, filename) { this.downloads.push({ blob, filename }); },
    onExportRecorded(_presetId, entry) { this.history.push(entry); },
    onStatus(status) { this.statuses.push(status); },
    setDubBusy(value) { this.dubBusy = value; },
    onUnlockSound() {},
    onNotify() {},
    logger: { error() {} },
  };
  context.exportIdentityRef.current = captureDubExportIdentity(context);
  return context;
}

test('cancelled export discards a late gateway response and records no successful history', async () => {
  const pending = deferred();
  const context = createContext(() => pending.promise);
  const action = createSubtitleDubExportAction(context);
  const request = action();
  assert.ok(context.exportControllerRef.current);
  context.exportControllerRef.current.abort();
  pending.resolve(new Blob(['late mp4'], { type: 'video/mp4' }));
  await request;
  assert.equal(context.downloads.length, 0);
  assert.equal(context.history.length, 0);
  assert.equal(context.dubBusy, false);
});

test('project revision change discards the completed response without download or history', async () => {
  const pending = deferred();
  const context = createContext(() => pending.promise);
  const request = createSubtitleDubExportAction(context)();
  context.exportIdentityRef.current = captureDubExportIdentity({ ...context, projectRevision: 2 });
  pending.resolve(new Blob(['obsolete mp4'], { type: 'video/mp4' }));
  await request;
  assert.equal(context.downloads.length, 0);
  assert.equal(context.history.length, 0);
  assert.ok(context.statuses.some(status => /project or dubbing settings changed/i.test(status.message)));
});

test('media timing and spill approval changes discard an obsolete export response', async () => {
  const pending = deferred();
  const context = createContext(() => pending.promise);
  const request = createSubtitleDubExportAction(context)();
  context.exportIdentityRef.current = captureDubExportIdentity({ ...context, mediaDuration: 2, spillApprovals: { 'cue-a': { approved: true } } });
  pending.resolve(new Blob(['obsolete mp4'], { type: 'video/mp4' }));
  await request;
  assert.equal(context.downloads.length, 0);
  assert.equal(context.history.length, 0);
});

test('export setting changes discard a delayed result without confusing equivalent recreated settings', async () => {
  const pending = deferred();
  const context = createContext(() => pending.promise);
  const equivalentIdentity = captureDubExportIdentity({
    ...context,
    speakerVoiceMap: {},
    dubMixSettings: { duckVolume: 0.15, dubVolume: 1, originalVolume: 1 },
    subtitleContext: { bilingual: false, useTranslation: false },
  });
  assert.equal(isDubExportIdentityCurrent(context.exportIdentityRef.current, equivalentIdentity), true);

  const request = createSubtitleDubExportAction(context)();
  context.exportIdentityRef.current = captureDubExportIdentity({ ...context, dubAudioMode: 'mute' });
  pending.resolve(new Blob(['obsolete mp4'], { type: 'video/mp4' }));
  await request;
  assert.equal(context.downloads.length, 0);
  assert.equal(context.history.length, 0);
});

test('revision conflict arising during export discards the completed response', async () => {
  const pending = deferred();
  const context = createContext(() => pending.promise);
  const request = createSubtitleDubExportAction(context)();
  context.exportIdentityRef.current = captureDubExportIdentity({ ...context, hasRevisionConflict: true });
  pending.resolve(new Blob(['conflicted mp4'], { type: 'video/mp4' }));
  await request;
  assert.equal(context.downloads.length, 0);
  assert.equal(context.history.length, 0);
});

test('unchanged project exports download and record history once', async () => {
  const context = createContext(async () => new Blob(['current mp4'], { type: 'video/mp4' }));
  await createSubtitleDubExportAction(context)();
  assert.equal(context.downloads.length, 1);
  assert.equal(context.downloads[0].filename, 'sample-original.mp4');
  assert.equal(context.history.length, 1);
  assert.equal(context.history[0].audioMode, 'original');
});
