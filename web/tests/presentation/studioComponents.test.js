import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { StorageError } from '../../src/domain/errors.js';
import { BUILT_IN_VOICES, DEFAULT_CHARACTER_ID } from '../../src/domain/voiceLibrary.js';

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CHAR_NISA = BUILT_IN_VOICES[0];
const CHAR_SOVATH = BUILT_IN_VOICES.find(item => item.id === 'char-sovath');

function createStubServices() {
  return {
    speechGateway: { checkAvailability: async () => true, uploadReferenceAudio: async () => ({}), synthesize: async () => ({}) },
    audioDecoder: { decodePeaks: async () => [] },
    logger: { debug() {}, warn() {}, error() {} },
    synthesizeSpeech: { execute: async () => ({}) },
    lockReferenceAudio: { execute: async file => ({ blob: file, fileName: file.name, mimeType: 'audio/wav' }) },
    voiceLibrary: { loadSaved: () => ({ entries: [], warning: null }), saveCustom: () => ({ entry: {}, entries: [] }), deleteCustom: () => [] },
    voiceAnchors: { loadAll: async () => ({}), pinCharacter: async p => p, updateAnchor: async () => null, unpinCharacter: async () => {} },
  };
}

async function withViteSsr(run) {
  const vite = await createServer({
    root: WEB_ROOT,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });
  try {
    return await run(vite);
  } finally {
    await vite.close();
  }
}

test('Studio SSR defaults to guided simple flow with advanced controls hidden', async () => {
  await withViteSsr(async vite => {
    const { StudioProvider } = await vite.ssrLoadModule('/src/presentation/StudioContext.jsx');
    const { ErrorBoundary } = await vite.ssrLoadModule('/src/presentation/components/ErrorBoundary.jsx');
    const { Studio } = await vite.ssrLoadModule('/src/presentation/components/Studio.jsx');

    const html = renderToStaticMarkup(
      React.createElement(
        StudioProvider,
        { services: createStubServices() },
        React.createElement(ErrorBoundary, { logger: createStubServices().logger }, React.createElement(Studio))
      )
    );

    assert.match(html, /id="sidebar-toggle"/);
    assert.match(html, /aria-label="Collapse sidebar"/);
    assert.match(html, /aria-controls="studio-sidebar"/);
    assert.ok(html.includes('id="character-select"'));
    assert.ok(html.includes('value="char-nisa"'));
    assert.ok(html.includes('Locks on 1st take'));
    assert.ok(html.includes('Khmer example'));
    assert.ok(html.includes('Browse &amp; preview voices'));
    assert.ok(html.includes('aria-label="Speech creation steps"'));
    assert.ok(html.includes('data-mode="simple"'));
    assert.match(html, /class="voice-advanced-controls" hidden=""/);
    assert.ok(html.includes('id="guidance"'));
    assert.equal(html.includes('id="engine"'), false);
    assert.equal(html.includes('VoxCPM2 online'), false);
    assert.ok(!/Voice type|Speaking speed|Conversation \(2/i.test(html));
  });
});

test('TTS toolbar exposes a keyboard-operable simple/advanced mode switch', async () => {
  await withViteSsr(async vite => {
    const { Toolbar } = await vite.ssrLoadModule('/src/presentation/components/Toolbar.jsx');
    const html = renderToStaticMarkup(React.createElement(Toolbar, {
      busy: false,
      generateDisabled: true,
      shortcut: 'Ctrl Enter',
      mode: 'simple',
      onModeChange() {},
    }));

    assert.match(html, /id="tts-mode-simple"[^>]*aria-pressed="true"/);
    assert.match(html, /id="tts-mode-advanced"[^>]*aria-pressed="false"/);
    assert.match(html, /aria-label="Speech workspace mode"/);
  });
});

test('simple TTS voice controls expose voice preview access without engine settings', async () => {
  await withViteSsr(async vite => {
    const { VoiceControls } = await vite.ssrLoadModule('/src/presentation/components/VoiceControls.jsx');
    const html = renderToStaticMarkup(React.createElement(VoiceControls, {
      mode: 'simple',
      characters: BUILT_IN_VOICES,
      anchors: {},
      activeCharacter: CHAR_NISA,
      activeAnchor: null,
      busy: false,
      options: { guidance: 2, steps: 10, seed: '' },
      lastSeed: null,
      transcriptRef: { current: null },
      actions: { onSelectCharacter() {}, onOpenNewCharacter() {} },
      onOpenTerminology() {},
    }));

    assert.ok(html.includes('id="character-select"'));
    assert.ok(html.includes('Locks on 1st take'));
    assert.match(html, /class="voice-advanced-controls" hidden=""/);
    assert.match(html, /id="guidance"/);
    assert.match(html, /id="open-tts-terminology"/);
    assert.match(html, /id="upload-reference-audio"/);
    assert.match(html, /id="new-character-button" hidden=""/);
    assert.match(html, /id="character-details-toggle" hidden=""/);
  });
});

test('simple ScriptEditor keeps an existing script safe and displays actionable input guidance', async () => {
  await withViteSsr(async vite => {
    const { ScriptEditor } = await vite.ssrLoadModule('/src/presentation/components/ScriptEditor.jsx');
    const html = renderToStaticMarkup(React.createElement(ScriptEditor, {
      scriptInput: { current: null },
      script: 'Existing words',
      count: 14,
      isOverLimit: false,
      canInsertSample: false,
      mode: 'simple',
      viewMode: 'segments',
      onReplaceScript() {},
      onScriptChange() {},
    }));

    assert.match(html, /id="script-guidance"/);
    assert.match(html, /10,000/);
    assert.match(html, /id="khmer-example"[^>]*disabled=""/);
    assert.match(html, /class="editor-advanced-actions" hidden=""/);
    assert.equal(html.includes('id="view-mode-segments"'), false);
    assert.ok(html.includes('id="format-khmer-numbers"') === false);

    const overLimitHtml = renderToStaticMarkup(React.createElement(ScriptEditor, {
      scriptInput: { current: null },
      script: ' '.repeat(10_001),
      count: 10_001,
      isOverLimit: true,
      canInsertSample: false,
      mode: 'simple',
      onReplaceScript() {},
      onScriptChange() {},
    }));
    assert.match(overLimitHtml, /aria-describedby="script-guidance character-count script-validation-empty script-validation"/);
    assert.match(overLimitHtml, /Remove 1 character to generate speech/);
  });
});

test('simple AudioPlayer shows plain-language progress and keeps cache details optional', async () => {
  await withViteSsr(async vite => {
    const { StudioProvider } = await vite.ssrLoadModule('/src/presentation/StudioContext.jsx');
    const { AudioPlayer } = await vite.ssrLoadModule('/src/presentation/components/AudioPlayer.jsx');
    const html = renderToStaticMarkup(React.createElement(
      StudioProvider,
      { services: createStubServices() },
      React.createElement(AudioPlayer, {
        mode: 'simple',
        workflowRun: { stages: ['prepare', 'cache', 'generate', 'finish', 'ready'], status: 'done' },
        recording: { id: 'tts-ready', elapsedMs: 120, sizeBytes: 42 },
        activeCharacter: CHAR_NISA,
        status: { message: 'Audio ready · cached · Nisa (char-nisa) · Seed 54', error: false },
      })
    ));

    assert.match(html, /id="generation-status"[^>]*>Audio ready · 120ms · 42 B/);
    assert.match(html, /<details class="generation-details">/);
    assert.ok(html.includes('Matching audio checked'));
    assert.ok(html.includes('cached · Nisa (char-nisa) · Seed 54'));
    assert.match(html, /class="player-advanced-actions" hidden=""/);
    assert.match(html, /class="player-advanced-output" hidden=""/);
  });
});

test('AudioPlayer renders the accessible voice match badge and failed match guidance', async () => {
  await withViteSsr(async vite => {
    const { StudioProvider } = await vite.ssrLoadModule('/src/presentation/StudioContext.jsx');
    const { AudioPlayer } = await vite.ssrLoadModule('/src/presentation/components/AudioPlayer.jsx');
    const html = renderToStaticMarkup(React.createElement(
      StudioProvider,
      { services: createStubServices() },
      React.createElement(AudioPlayer, {
        mode: 'simple',
        recording: { id: 'take-fail', voiceVerification: { verdict: 'fail', speakerSimilarity: 0.44, attempts: 3 } },
        activeCharacter: CHAR_NISA,
        status: { message: 'Audio ready', error: false },
      })
    ));
    assert.match(html, /class="voice-match-badge is-fail"[^>]*>Voice match · 44% \(retried 2×\)/);
    assert.match(html, /clearer 3–10 second sample or checking its transcript/);

    const unavailableHtml = renderToStaticMarkup(React.createElement(
      StudioProvider,
      { services: createStubServices() },
      React.createElement(AudioPlayer, {
        mode: 'simple',
        recording: { id: 'take-unavail', voiceVerification: { version: 1, status: 'unavailable', verdict: 'unavailable', attempts: 1 } },
        activeCharacter: CHAR_NISA,
        status: { message: 'Audio ready', error: false },
      })
    ));
    assert.match(unavailableHtml, /data-verification-status="unavailable"/);
    assert.match(unavailableHtml, /Voice match · Unavailable/);

    const skippedDisabledHtml = renderToStaticMarkup(React.createElement(
      StudioProvider,
      { services: createStubServices() },
      React.createElement(AudioPlayer, {
        mode: 'simple',
        recording: { id: 'take-skip', voiceVerification: { version: 1, status: 'skipped', verdict: 'skipped', skipReason: 'disabled', attempts: 1 } },
        activeCharacter: CHAR_NISA,
        status: { message: 'Audio ready', error: false },
      })
    ));
    assert.match(skippedDisabledHtml, /data-verification-status="skipped"/);
    assert.match(skippedDisabledHtml, /Voice match · Skipped/);

    const skippedNoRefHtml = renderToStaticMarkup(React.createElement(
      StudioProvider,
      { services: createStubServices() },
      React.createElement(AudioPlayer, {
        mode: 'simple',
        recording: { id: 'take-noref', voiceVerification: { version: 1, status: 'skipped', verdict: 'skipped', skipReason: 'no_reference_audio', attempts: 1 } },
        activeCharacter: CHAR_NISA,
        status: { message: 'Audio ready', error: false },
      })
    ));
    assert.doesNotMatch(skippedNoRefHtml, /voice-match-badge/);
  });
});

test('VoiceControls displays locked dropdown label, uploaded filename, anchor warning, and busy guards', async () => {
  await withViteSsr(async vite => {
    const { VoiceControls } = await vite.ssrLoadModule('/src/presentation/components/VoiceControls.jsx');
    const anchors = {
      [CHAR_NISA.id]: {
        characterId: CHAR_NISA.id,
        source: 'upload',
        fileName: 'nisa-reference.mp3',
        exactClone: true,
        promptText: 'សួស្តី',
        blob: new Blob(['ID3'], { type: 'audio/mpeg' }),
      },
    };
    const html = renderToStaticMarkup(
      React.createElement(VoiceControls, {
        characters: BUILT_IN_VOICES,
        anchors,
        activeCharacter: CHAR_NISA,
        activeAnchor: anchors[CHAR_NISA.id],
        anchorWarning: 'Could not load saved character voices.',
        busy: true,
        options: { guidance: 2, steps: 10, seed: '', denoiseReference: false },
        lastSeed: null,
        transcriptRef: { current: null },
        actions: {
          onSelectCharacter() {},
          onOpenNewCharacter() {},
          onUploadSample() {},
          onResetVoice() {},
          onUpdateAnchor() {},
          onChangeOption() {},
        },
      })
    );

    assert.ok(html.includes('Nisa — Warm &amp; natural (Locked)'));
    assert.ok(html.includes('Voice locked'));
    assert.ok(html.includes('Locked sample: nisa-reference.mp3'));
    assert.ok(html.includes('Could not load saved character voices.'));
    assert.ok(html.includes('id="locked-transcript"'));
    assert.equal(html.includes('id="character-help"'), false);
    assert.match(html, /id="character-details-toggle"[^>]*aria-expanded="false"/);
    assert.match(html, /id="character-details-panel"[^>]*hidden=""/);
    assert.match(html, /id="upload-reference-audio"[^>]*disabled=""/);
    assert.match(html, /id="reset-character-voice"[^>]*disabled=""/);

    const generatedHtml = renderToStaticMarkup(
      React.createElement(VoiceControls, {
        characters: BUILT_IN_VOICES,
        anchors: { [CHAR_NISA.id]: { characterId: CHAR_NISA.id, source: 'generated', exactClone: false, promptText: 'សួស្តី', blob: new Blob(['RIFF']) } },
        activeCharacter: CHAR_NISA,
        activeAnchor: { characterId: CHAR_NISA.id, source: 'generated', exactClone: false, promptText: 'សួស្តី', blob: new Blob(['RIFF']) },
        anchorWarning: null, busy: false,
        options: { guidance: 2, steps: 10, seed: '', denoiseReference: false },
        lastSeed: null, transcriptRef: { current: null },
        actions: { onSelectCharacter() {}, onOpenNewCharacter() {}, onUploadSample() {}, onResetVoice() {}, onUpdateAnchor() {}, onChangeOption() {} },
      })
    );
    assert.ok(generatedHtml.includes('id="exact-voice-match"'));
    assert.ok(generatedHtml.includes('id="master-audio"'));
    assert.ok(generatedHtml.includes('id="auto-format-khmer"'));
    assert.ok(generatedHtml.includes('id="lock-seed"'));
    assert.ok(generatedHtml.includes('id="style-mode"'));
    assert.match(generatedHtml, /id="master-audio"[^>]*checked=""/);
    assert.match(generatedHtml, /id="auto-format-khmer"[^>]*checked=""/);
    assert.match(generatedHtml, /id="lock-seed"[^>]*checked=""/);
    assert.ok(generatedHtml.includes('id="verify-voice-consistency"'));

    const transcribeHtml = renderToStaticMarkup(React.createElement(VoiceControls, {
      characters: BUILT_IN_VOICES,
      anchors: { [CHAR_NISA.id]: { characterId: CHAR_NISA.id, source: 'upload', promptText: '', blob: new Blob(['RIFF']) } },
      activeCharacter: CHAR_NISA,
      activeAnchor: { characterId: CHAR_NISA.id, source: 'upload', promptText: '', blob: new Blob(['RIFF']) },
      anchorWarning: null, busy: false,
      options: { guidance: 2, steps: 10, seed: '' }, lastSeed: null, transcriptRef: { current: null },
      mediaSubtitleGateway: { transcribeVideo: async () => ({ segments: [] }) },
      actions: { onSelectCharacter() {}, onOpenNewCharacter() {}, onUploadSample() {}, onResetVoice() {}, onUpdateAnchor() {}, onChangeOption() {} },
    }));
    assert.match(transcribeHtml, /id="transcribe-anchor-btn"/);
    assert.match(transcribeHtml, /Auto-transcribe sample/);

    const customStyleHtml = renderToStaticMarkup(
      React.createElement(VoiceControls, {
        characters: BUILT_IN_VOICES,
        anchors: {},
        activeCharacter: CHAR_NISA,
        activeAnchor: null,
        anchorWarning: null, busy: false,
        options: { guidance: 2, steps: 10, seed: '', styleMode: 'custom', customStyle: 'News host' },
        lastSeed: null, transcriptRef: { current: null },
        actions: { onSelectCharacter() {}, onOpenNewCharacter() {}, onUploadSample() {}, onResetVoice() {}, onUpdateAnchor() {}, onChangeOption() {} },
      })
    );
    assert.ok(customStyleHtml.includes('id="custom-style"'));

    const { ScriptEditor } = await vite.ssrLoadModule('/src/presentation/components/ScriptEditor.jsx');
    const numericScriptHtml = renderToStaticMarkup(
      React.createElement(ScriptEditor, {
        scriptInput: { current: null }, script: 'តម្លៃ 1500៛', count: 10, isOverLimit: false,
        onReplaceScript() {}, onScriptChange() {}, onScriptKey() {},
      })
    );
    const plainScriptHtml = renderToStaticMarkup(
      React.createElement(ScriptEditor, {
        scriptInput: { current: null }, script: 'សួស្តី', count: 2, isOverLimit: false,
        onReplaceScript() {}, onScriptChange() {}, onScriptKey() {},
      })
    );
    assert.ok(numericScriptHtml.includes('id="format-khmer-numbers"'));
    assert.equal(plainScriptHtml.includes('id="format-khmer-numbers"'), false);
  });
});

test('AudioPlayer resolvePinControlState prevents cross-character lock and differentiates Take 1 vs Take 2', async () => {
  await withViteSsr(async vite => {
    const { StudioProvider } = await vite.ssrLoadModule('/src/presentation/StudioContext.jsx');
    const { AudioPlayer, resolvePinControlState } = await vite.ssrLoadModule('/src/presentation/components/AudioPlayer.jsx');

    const take1 = { id: 'take-1', characterId: CHAR_NISA.id, characterName: CHAR_NISA.name, blob: new Blob(['RIFF']), seed: 10 };
    const take2 = { id: 'take-2', characterId: CHAR_NISA.id, characterName: CHAR_NISA.name, blob: new Blob(['RIFF']), seed: 20 };

    const crossChar = resolvePinControlState({ recording: take1, activeCharacter: CHAR_SOVATH, activeAnchor: null });
    assert.equal(crossChar.disabled, true);
    assert.equal(crossChar.isLocked, false);
    assert.equal(crossChar.label, 'Recorded as Nisa');

    const samePinned = resolvePinControlState({
      recording: take1,
      activeCharacter: CHAR_NISA,
      activeAnchor: { takeId: 'take-1' },
    });
    assert.equal(samePinned.disabled, true);
    assert.equal(samePinned.isLocked, true);
    assert.equal(samePinned.label, 'Locked to Nisa');

    const take2State = resolvePinControlState({
      recording: take2,
      activeCharacter: CHAR_NISA,
      activeAnchor: { takeId: 'take-1' },
    });
    assert.equal(take2State.disabled, false);
    assert.equal(take2State.label, "Use as Nisa's voice");

    const html = renderToStaticMarkup(
      React.createElement(
        StudioProvider,
        { services: createStubServices() },
        React.createElement(AudioPlayer, {
          recording: take1,
          activeCharacter: CHAR_SOVATH,
          activeAnchor: null,
          status: { message: 'Audio ready', error: false },
          onPinTake() {},
          onPlaybackError() {},
        })
      )
    );
    assert.ok(html.includes('Recorded as Nisa'));
    assert.ok(!html.includes("Set as Sovath's voice"));
    assert.ok(html.includes('id="preview-volume"'));
    assert.ok(html.includes('aria-valuetext="100%"'));
    assert.ok(html.includes('id="preview-volume-value"'));
  });
});

test('VoiceLibrary disables mutations when busy and renders Create character modal controls', async () => {
  await withViteSsr(async vite => {
    const { VoiceLibrary } = await vite.ssrLoadModule('/src/presentation/components/VoiceLibrary.jsx');
    const customChar = {
      id: 'char-custom-9',
      name: 'Pisey',
      role: 'Custom character',
      category: 'female',
      traits: '1 person · Saved character',
      description: 'Gentle Khmer voice',
      isBuiltIn: false,
    };
    const html = renderToStaticMarkup(
      React.createElement(VoiceLibrary, {
        open: false,
        openSaveForm: false,
        busy: true,
        library: {
          matches: [customChar],
          warning: null,
          filters: { search: '', source: '', category: '' },
          updateFilter() {},
        },
        anchors: { [customChar.id]: { blob: new Blob(['RIFF']) } },
        onSelectVoice() {},
        onCreateCharacter: async () => {},
        onDeleteCharacter() {},
        onUnpinAnchor() {},
        onClose() {},
      })
    );

    assert.ok(html.includes('ID: char-custom-9'));
    assert.ok(html.includes('Voice locked'));
    assert.match(html, /class="button subtle-button library-unpin"[^>]*disabled=""/);
    assert.match(html, /class="button subtle-button library-delete"[^>]*disabled=""/);

    const createModeHtml = renderToStaticMarkup(
      React.createElement(VoiceLibrary, {
        open: false,
        openSaveForm: true,
        busy: false,
        library: {
          matches: [customChar],
          warning: null,
          filters: { search: '', source: '', category: '' },
          updateFilter() {},
        },
        anchors: {},
        onSelectVoice() {},
        onCreateCharacter: async () => {},
        onDeleteCharacter() {},
        onUnpinAnchor() {},
        onClose() {},
      })
    );
    assert.ok(createModeHtml.includes('id="save-voice-name"'));
    assert.ok(createModeHtml.includes('id="save-voice-category"'));
    assert.ok(createModeHtml.includes('id="confirm-save-voice"'));
    assert.equal(createModeHtml.includes('id="library-results"'), false);

    const { StudioProvider } = await vite.ssrLoadModule('/src/presentation/StudioContext.jsx');
    const { AudioPlayer } = await vite.ssrLoadModule('/src/presentation/components/AudioPlayer.jsx');
    const idlePlayerHtml = renderToStaticMarkup(
      React.createElement(
        StudioProvider,
        { services: createStubServices() },
        React.createElement(AudioPlayer, {
          recording: null,
          activeCharacter: customChar,
          activeAnchor: null,
          status: { message: 'No audio generated yet', error: false },
          onPinTake() {},
          onPlaybackError() {},
        })
      )
    );
    assert.ok(idlePlayerHtml.includes('data-has-audio="false"'));
  });
});

test('dedicated Voice Library workspace reuses catalog metadata without inventing per-profile languages', async () => {
  await withViteSsr(async vite => {
    const { VoiceLibraryWorkspace } = await vite.ssrLoadModule('/src/presentation/components/VoiceLibraryWorkspace.jsx');
    const customVoice = {
      id: 'char-pisey',
      name: 'Pisey',
      role: 'Custom character',
      category: 'female',
      traits: '1 person · Saved character',
      description: 'Gentle storytelling voice',
      isBuiltIn: false,
    };
    const html = renderToStaticMarkup(React.createElement(VoiceLibraryWorkspace, {
      hidden: false,
      library: {
        matches: [customVoice],
        favoriteIds: [],
        filters: { search: '', source: '', category: '', showFavorites: '', sampleLanguage: 'en' },
        updateFilter() {},
      },
      anchors: { [customVoice.id]: { source: 'upload', blob: new Blob(['RIFF']) } },
      selectedCharacterId: customVoice.id,
      actionStatus: { message: 'Selected Pisey.', error: false },
      onSelectVoice() {},
      onCreateCharacter: async () => {},
      onDeleteCharacter() {},
      onUnpinAnchor() {},
    }));

    assert.match(html, /<h1[^>]*>My Voices<\/h1>/);
    assert.match(html, /Gentle storytelling voice/);
    assert.match(html, /Reference sample saved/);
    assert.match(html, /Previews are generated on demand in Khmer or English/);
    assert.match(html, /Language availability is not assigned per profile/);
    assert.match(html, /voice-workspace-library-search/);
    assert.doesNotMatch(html, /id="library-search"/);
    assert.match(html, /Use voice/);
    assert.match(html, /Selected Pisey/);
  });
});

test('finalizeCharacterGeneration pins first take and guards against mid-flight upload, reset, or deletion races', async () => {
  await withViteSsr(async vite => {
    const { finalizeCharacterGeneration } = await vite.ssrLoadModule('/src/presentation/components/Studio.jsx');
    const logger = { error() {} };
    const result = {
      uploadedFileData: { path: '/tmp/u.wav' },
      recording: { id: 'take-1', anchorBlob: new Blob(['RIFF']), anchorTranscript: ' សួស្តី ', seed: 58 },
    };

    const pinnedCalls = [];
    const cachedCalls = [];
    const actions = {
      rerolledIdsRef: { current: new Set([CHAR_NISA.id]) },
      setCachedUpload: (id, data) => cachedCalls.push({ id, data }),
    };

    // Normal Take 1 pins once
    const msg = await finalizeCharacterGeneration({
      result,
      submittedCharacter: CHAR_NISA,
      submittedRevision: 0,
      characterExists: () => true,
      actions,
      anchorApi: {
        hasAnchor: () => false,
        getRevision: () => 0,
        pinCharacterAnchor: async rec => pinnedCalls.push(rec),
      },
      logger,
    });
    assert.equal(pinnedCalls.length, 1);
    assert.equal(pinnedCalls[0].promptText, 'សួស្តី');
    assert.equal(pinnedCalls[0].exactClone, true);
    assert.equal(pinnedCalls[0].seed, 58);
    assert.equal(cachedCalls.length, 1);
    assert.equal(actions.rerolledIdsRef.current.has(CHAR_NISA.id), false);
    assert.match(msg, /Locked 1-person voice for Nisa \(char-nisa\)/);

    // Race 1: anchor modified mid-flight (e.g. upload or reset)
    await finalizeCharacterGeneration({
      result,
      submittedCharacter: CHAR_NISA,
      submittedRevision: 0,
      characterExists: () => true,
      actions,
      anchorApi: {
        hasAnchor: () => false,
        getRevision: () => 1,
        pinCharacterAnchor: async rec => pinnedCalls.push(rec),
      },
      logger,
    });
    assert.equal(pinnedCalls.length, 1);

    // Race 2: custom character deleted mid-flight
    await finalizeCharacterGeneration({
      result,
      submittedCharacter: { id: 'char-deleted', name: 'Ghost' },
      submittedRevision: 0,
      characterExists: () => false,
      actions,
      anchorApi: {
        hasAnchor: () => false,
        getRevision: () => 0,
        pinCharacterAnchor: async rec => pinnedCalls.push(rec),
      },
      logger,
    });
    assert.equal(pinnedCalls.length, 1);
  });
});

test('resolveEffectiveSeed uses character defaultSeed only before locking or resetting', async () => {
  await withViteSsr(async vite => {
    const { resolveEffectiveSeed } = await vite.ssrLoadModule('/src/presentation/hooks/useCharacterActions.js');
    assert.equal(resolveEffectiveSeed({ rawSeed: '', character: CHAR_NISA, hasAnchor: false, rerolledIds: new Set() }), CHAR_NISA.defaultSeed);
    assert.equal(resolveEffectiveSeed({ rawSeed: '', character: CHAR_NISA, hasAnchor: true, rerolledIds: new Set() }), '');
    assert.equal(resolveEffectiveSeed({ rawSeed: '', character: CHAR_NISA, hasAnchor: true, rerolledIds: new Set(), anchorSeed: 888 }), 888);
    assert.equal(resolveEffectiveSeed({ rawSeed: '', character: CHAR_NISA, hasAnchor: true, rerolledIds: new Set(), lockedSeed: 777, anchorSeed: 888 }), 777);
    assert.equal(resolveEffectiveSeed({ rawSeed: '', character: CHAR_NISA, hasAnchor: true, rerolledIds: new Set(), lockedSeed: 777 }), 777);
    assert.equal(resolveEffectiveSeed({ rawSeed: '', character: CHAR_NISA, hasAnchor: true, rerolledIds: new Set([CHAR_NISA.id]), lockedSeed: 777 }), '');
    assert.equal(resolveEffectiveSeed({ rawSeed: '', character: CHAR_NISA, hasAnchor: false, rerolledIds: new Set([CHAR_NISA.id]) }), '');
    assert.equal(resolveEffectiveSeed({ rawSeed: '999', character: CHAR_NISA, hasAnchor: true, rerolledIds: new Set() }), '999');
  });
});

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

test('createVoiceAnchorStore coalesces rapid promptText keystrokes, guards against out-of-order overwrites, and rolls back failed writes', async () => {
  await withViteSsr(async vite => {
    const { createVoiceAnchorStore } = await vite.ssrLoadModule('/src/presentation/hooks/useVoiceAnchors.js');
    const initialAnchor = { characterId: CHAR_NISA.id, source: 'upload', exactClone: true, promptText: 'init', blob: new Blob(['RIFF']) };
    let persisted = { ...initialAnchor };
    const gates = [];
    const updateCalls = [];
    const unpinCalls = [];
    let failMode = false;

    const voiceAnchors = {
      loadAll: async () => ({ [CHAR_NISA.id]: { ...persisted } }),
      pinCharacter: async params => {
        persisted = { ...params, updatedAt: Date.now() };
        return persisted;
      },
      async updateAnchor(id, patch) {
        updateCalls.push({ id, patch });
        if (gates.length) await gates.shift().promise;
        if (failMode) throw new StorageError('IndexedDB write failed');
        persisted = { ...persisted, ...patch, updatedAt: Date.now() };
        return persisted;
      },
      async unpinCharacter(id) {
        unpinCalls.push(id);
        persisted = null;
      },
    };

    const snapshots = [];
    const store = createVoiceAnchorStore({
      voiceAnchors,
      logger: { debug() {}, error() {} },
      onStateChange: snap => snapshots.push(snap),
    });
    await store.loadAll();
    assert.equal(store.state.isLoaded, true);
    assert.equal(store.state.anchors[CHAR_NISA.id].promptText, 'init');

    // Rapid keystrokes while 1st update is genuinely mid-flight
    const gate1 = createDeferred();
    gates.push(gate1);
    const p1 = store.updateCharacterAnchor(CHAR_NISA.id, { promptText: 'a' });
    assert.equal(store.state.anchors[CHAR_NISA.id].promptText, 'a');
    await Promise.resolve();
    assert.equal(updateCalls.length, 1);

    const p2 = store.updateCharacterAnchor(CHAR_NISA.id, { promptText: 'ab' });
    const p3 = store.updateCharacterAnchor(CHAR_NISA.id, { promptText: 'abc' });
    const p4 = store.updateCharacterAnchor(CHAR_NISA.id, { exactClone: false });
    assert.equal(store.state.anchors[CHAR_NISA.id].promptText, 'abc');
    assert.equal(store.state.anchors[CHAR_NISA.id].exactClone, false);
    assert.equal(updateCalls.length, 1);

    gate1.resolve();
    await Promise.all([p1, p2, p3, p4]);
    assert.equal(updateCalls.length, 2);
    assert.deepEqual(updateCalls[1].patch, { promptText: 'abc', exactClone: false });
    assert.equal(store.state.anchors[CHAR_NISA.id].promptText, 'abc');
    assert.equal(store.state.anchors[CHAR_NISA.id].exactClone, false);

    // Failed write #1 while batch #2 is pending and #2 also fails -> rolls back to last genuinely persisted snapshot ('abc')
    failMode = true;
    const gateFail1 = createDeferred();
    gates.push(gateFail1);
    const fail1 = store.updateCharacterAnchor(CHAR_NISA.id, { promptText: 'fail-1' });
    await Promise.resolve();
    const fail2 = store.updateCharacterAnchor(CHAR_NISA.id, { promptText: 'fail-2' });
    assert.equal(store.state.anchors[CHAR_NISA.id].promptText, 'fail-2');
    gateFail1.resolve();
    await assert.rejects(() => fail1, StorageError);
    await assert.rejects(() => fail2, StorageError);
    assert.equal(store.state.anchors[CHAR_NISA.id].promptText, 'abc');

    // Unpinning cancels queued updates and runs after active write finishes
    failMode = false;
    const gateBeforeUnpin = createDeferred();
    gates.push(gateBeforeUnpin);
    const activeWrite = store.updateCharacterAnchor(CHAR_NISA.id, { promptText: 'inflight' });
    await Promise.resolve();
    const queuedWrite = store.updateCharacterAnchor(CHAR_NISA.id, { promptText: 'should-cancel' });
    const pendingUnpin = store.unpinCharacterAnchor(CHAR_NISA.id);
    assert.deepEqual(unpinCalls, []);
    gateBeforeUnpin.resolve();
    const [, queuedResult] = await Promise.all([activeWrite, queuedWrite, pendingUnpin]);
    assert.equal(queuedResult, null);
    assert.deepEqual(unpinCalls, [CHAR_NISA.id]);
    assert.equal(store.hasAnchor(CHAR_NISA.id), false);

    // loadAll error surfaces anchorWarning cleanly and still marks isLoaded
    const failingStore = createVoiceAnchorStore({
      voiceAnchors: {
        loadAll: async () => { throw new StorageError('IDB blocked'); },
        pinCharacter: async () => {},
        updateAnchor: async () => null,
        unpinCharacter: async () => {},
      },
      logger: { debug() {}, error() {} },
    });
    await failingStore.loadAll();
    assert.equal(failingStore.state.isLoaded, true);
    assert.equal(failingStore.state.anchorWarning, 'Could not load saved character voices.');
  });
});

test('createVoiceLibraryActions rethrows delete errors after updating warning', async () => {
  await withViteSsr(async vite => {
    const { createVoiceLibraryActions } = await vite.ssrLoadModule('/src/presentation/hooks/useVoiceLibrary.js');
    let stored = { entries: [{ id: 'char-custom-1', name: 'Pisey' }], warning: null };
    const setStored = updater => { stored = typeof updater === 'function' ? updater(stored) : updater; };

    const actions = createVoiceLibraryActions({
      saveCustom: () => { throw new StorageError('Cannot save'); },
      deleteCustom: () => { throw new StorageError('Quota exceeded'); },
    }, setStored);

    assert.throws(() => actions.deleteVoice('char-custom-1'), StorageError);
    assert.equal(stored.warning, 'Quota exceeded');
    assert.equal(stored.entries.length, 1);
  });
});

test('character actions handle onUpdateAnchor errors, prevent false delete success on StorageError, and roll back failed creates', async () => {
  await withViteSsr(async vite => {
    const { createCharacterActionHandlers } = await vite.ssrLoadModule('/src/presentation/hooks/useCharacterActions.js');
    const { buildVoiceActions } = await vite.ssrLoadModule('/src/presentation/components/Studio.jsx');

    const customChar = { id: 'char-custom-1', name: 'Pisey', isBuiltIn: false };
    const errors = [];
    const statuses = [];
    const selectedIds = [];
    const unpinnedIds = [];
    let cancelled = false;
    let deleteShouldThrow = true;
    let unpinShouldThrow = false;
    let projectReference = null;
    let currentProjectSnapshots = [];
    let projectLookupShouldThrow = false;
    let injectEditorReferenceAfterLookup = false;
    let projectLookupGate = null;
    let deleteAttempts = 0;
    const mutationLockStates = [];

    const ctx = {
      activeCharacter: customChar,
      library: {
        allVoices: [customChar, ...BUILT_IN_VOICES],
        saveVoice: () => ({ id: 'char-custom-2', name: 'NewChar' }),
        deleteVoice: id => {
          deleteAttempts += 1;
          if (deleteShouldThrow) throw new StorageError('Could not save voices to browser storage.');
          return id;
        },
      },
      synthesis: {
        activeCharacterId: customChar.id,
        recording: null,
        cancel: () => { cancelled = true; },
        setStatus: status => statuses.push(status),
      },
      anchorApi: {
        updateCharacterAnchor: async () => { throw new StorageError('IDB write failed'); },
        unpinCharacterAnchor: async id => {
          if (unpinShouldThrow) throw new StorageError('IDB delete failed');
          unpinnedIds.push(id);
        },
        pinCharacterAnchor: async () => { throw new StorageError('IDB pin failed'); },
      },
      lockReferenceAudio: { execute: async file => ({ blob: file, fileName: file.name }) },
      logger: { error: (loc, err, meta) => errors.push({ loc, err, meta }) },
      uploadedRefsRef: { current: { [customChar.id]: { path: '/tmp/ref.wav' } } },
      rerolledIdsRef: { current: new Set() },
      onCharacterSelected: id => selectedIds.push(id),
      onCloseLibrary: () => {},
      getCurrentProjectSnapshots: () => currentProjectSnapshots,
      onMutationLockChange: state => mutationLockStates.push(state),
      findVoiceProjectReference: async () => {
        if (projectLookupGate) await projectLookupGate;
        if (projectLookupShouldThrow) {
          throw new Error('Project storage is unavailable.\r\nError stack details\r\n at storage.js:1');
        }
        if (injectEditorReferenceAfterLookup) {
          currentProjectSnapshots = [{ id: 'new-editor-ref', title: 'Changed during check', payload: { voiceId: customChar.id } }];
          injectEditorReferenceAfterLookup = false;
        }
        return projectReference;
      },
    };

    const handlers = createCharacterActionHandlers(ctx);
    const voiceActions = buildVoiceActions({
      actions: handlers,
      activeCharacter: customChar,
      setLibraryModal() {},
      setOptions() {},
    });

    // 1. Studio onUpdateAnchor delegates to handleUpdateAnchor and never leaks unhandled rejections
    voiceActions.onUpdateAnchor({ promptText: 'សួស្តី' });
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(errors[0].loc, 'useCharacterActions.handleUpdateAnchor');
    assert.deepEqual(statuses[0], { message: 'IDB write failed', error: true });

    // 2. Existing and unsaved project references prevent any profile or anchor mutation
    projectReference = { id: 'saved-project-1', title: 'Saved dub' };
    await handlers.handleDeleteCharacter(customChar.id);
    assert.equal(deleteAttempts, 0);
    assert.deepEqual(unpinnedIds, []);
    assert.deepEqual(selectedIds, []);
    assert.match(statuses.at(-1).message, /saved or recoverable project “Saved dub” uses this voice/);

    projectReference = { id: '', title: 'Crash recovery copy', recoverableDraft: true };
    await handlers.handleDeleteCharacter(customChar.id);
    assert.equal(deleteAttempts, 0);
    assert.match(statuses.at(-1).message, /recoverable local draft “Crash recovery copy” uses this voice/);

    projectReference = null;
    currentProjectSnapshots = [{ id: 'draft-1', title: 'Current draft', payload: { voiceId: customChar.id } }];
    await handlers.handleDeleteCharacter(customChar.id);
    assert.equal(deleteAttempts, 0);
    assert.match(statuses.at(-1).message, /current open project “Current draft” uses this voice/);

    // A speaker assignment alone protects the profile before any narration take exists.
    currentProjectSnapshots = [{
      id: 'speaker-only-draft',
      title: 'Speaker-only draft',
      segments: [{ id: 'cue-1', speakerId: 'speaker-1', text: 'No generated narration yet.' }],
      payload: { subtitleOptions: { speakerVoiceMap: { 'speaker-1': customChar.id } } },
    }];
    await handlers.handleDeleteCharacter(customChar.id);
    assert.equal(deleteAttempts, 0);
    assert.match(statuses.at(-1).message, /current open project “Speaker-only draft” uses this voice/);

    // Missing catalog entries still resolve by stored ID and cannot bypass editor protection.
    const unavailableVoiceId = 'char-unavailable-profile';
    assert.equal(ctx.library.allVoices.some(voice => voice.id === unavailableVoiceId), false);
    currentProjectSnapshots = [{
      id: 'unavailable-speaker-draft',
      title: 'Unavailable speaker draft',
      segments: [{ id: 'cue-2', speakerId: 'speaker-2', text: 'No generated narration yet.' }],
      payload: { subtitleOptions: { speakerVoiceMap: { 'speaker-2': unavailableVoiceId } } },
    }];
    await handlers.handleDeleteCharacter(unavailableVoiceId);
    assert.equal(deleteAttempts, 0);
    assert.match(statuses.at(-1).message, /current open project “Unavailable speaker draft” uses this voice/);

    currentProjectSnapshots = [];
    projectLookupShouldThrow = true;
    await handlers.handleDeleteCharacter(customChar.id);
    assert.equal(deleteAttempts, 0);
    assert.match(statuses.at(-1).message, /Could not verify whether a project uses this voice\. Nothing was deleted; Project storage is unavailable\./);
    assert.doesNotMatch(statuses.at(-1).message, /Error stack details|storage\.js|[\r\n]/);
    projectLookupShouldThrow = false;

    // The editor is checked again after saved-project verification, immediately before delete.
    currentProjectSnapshots = [];
    injectEditorReferenceAfterLookup = true;
    await handlers.handleDeleteCharacter(customChar.id);
    assert.equal(deleteAttempts, 0);
    assert.match(statuses.at(-1).message, /current open project “Changed during check” uses this voice/);
    currentProjectSnapshots = [];

    // Conflicting profile mutations are rejected while reference verification is in flight.
    let finishProjectLookup;
    projectLookupGate = new Promise(resolve => { finishProjectLookup = resolve; });
    const deleteInFlight = handlers.handleDeleteCharacter(customChar.id);
    await Promise.resolve();
    assert.equal(await handlers.handleResetVoice(customChar.id), false);
    assert.deepEqual(unpinnedIds, []);
    finishProjectLookup();
    projectLookupGate = null;
    await deleteInFlight;
    assert.equal(mutationLockStates.includes(true), true);
    assert.equal(mutationLockStates.at(-1), false);

    // 3. Delete failure in localStorage must NOT unpin IndexedDB, switch character, or report success
    await handlers.handleDeleteCharacter(customChar.id);
    assert.deepEqual(unpinnedIds, []);
    assert.deepEqual(selectedIds, []);
    assert.equal(cancelled, false);
    assert.ok(ctx.uploadedRefsRef.current[customChar.id]);
    assert.equal(statuses.at(-1).error, true);
    assert.doesNotMatch(statuses.at(-1).message, /Deleted character/);

    // 4. Delete success cleans cache, resets active character, unpins IndexedDB, and reports success
    deleteShouldThrow = false;
    await handlers.handleDeleteCharacter(customChar.id);
    assert.equal(cancelled, true);
    assert.equal(ctx.uploadedRefsRef.current[customChar.id], undefined);
    assert.deepEqual(selectedIds, [DEFAULT_CHARACTER_ID]);
    assert.deepEqual(unpinnedIds, [customChar.id]);
    assert.deepEqual(statuses.at(-1), { message: 'Deleted voice profile Pisey (char-custom-1).', error: false });

    // 5. Create character rollback when pin fails, even if rollback deleteVoice also throws
    deleteShouldThrow = true;
    await assert.rejects(
      () => handlers.handleCreateCharacter({ name: 'NewChar', audioFile: new Blob(['RIFF']) }),
      err => err instanceof StorageError && err.message === 'IDB pin failed'
    );
    assert.equal(errors.at(-1).loc, 'useCharacterActions.handleCreateCharacter.rollback');

    // 6. Unpin failure after successful localStorage delete logs and warns clearly
    deleteShouldThrow = false;
    unpinShouldThrow = true;
    await handlers.handleDeleteCharacter(customChar.id);
    assert.equal(statuses.at(-1).error, true);
    assert.match(statuses.at(-1).message, /IDB delete failed/);
  });
});

test('createVoiceAnchorStore preserves microtask-interleaved edits and rolls back cancelled patches when pin/unpin fails', async () => {
  await withViteSsr(async vite => {
    const { createVoiceAnchorStore } = await vite.ssrLoadModule('/src/presentation/hooks/useVoiceAnchors.js');
    let persisted = { characterId: CHAR_NISA.id, source: 'upload', exactClone: true, promptText: 'init', blob: new Blob(['RIFF']) };
    const gates = [];
    let failPin = false;
    let failUnpin = false;
    let loadShouldThrow = true;

    const store = createVoiceAnchorStore({
      voiceAnchors: {
        loadAll: async () => {
          if (loadShouldThrow) throw new StorageError('IDB unavailable');
          return { [CHAR_NISA.id]: { ...persisted } };
        },
        async pinCharacter(params) {
          if (failPin) throw new StorageError('Pin quota full');
          persisted = { ...params, updatedAt: Date.now() };
          return persisted;
        },
        async updateAnchor(_id, patch) {
          if (gates.length) await gates.shift().promise;
          persisted = { ...persisted, ...patch, updatedAt: Date.now() };
          return persisted;
        },
        async unpinCharacter() {
          if (failUnpin) throw new StorageError('Unpin blocked');
          persisted = null;
        },
      },
      logger: { debug() {}, error() {} },
    });

    // Failed loadAll sets warning, subsequent successful loadAll clears it
    await store.loadAll();
    assert.equal(store.state.anchorWarning, 'Could not load saved character voices.');
    loadShouldThrow = false;
    await store.loadAll();
    assert.equal(store.state.anchorWarning, null);

    // 1. Microtask edit interleaved between drainCharacterQueue and batch 2 execution must NOT regress to 'ab'
    const gate1 = createDeferred();
    const gate2 = createDeferred();
    gates.push(gate1, gate2);
    const p1 = store.updateCharacterAnchor(CHAR_NISA.id, { promptText: 'a' });
    await Promise.resolve();
    const p2 = store.updateCharacterAnchor(CHAR_NISA.id, { promptText: 'ab' });
    gate1.resolve();
    await p1;
    const p3 = store.updateCharacterAnchor(CHAR_NISA.id, { promptText: 'abc' });
    assert.equal(store.state.anchors[CHAR_NISA.id].promptText, 'abc');
    gate2.resolve();
    await p2;
    assert.equal(store.state.anchors[CHAR_NISA.id].promptText, 'abc');
    await p3;
    assert.equal(persisted.promptText, 'abc');

    // 2. Failed unpin after cancelPendingPatch rolls back cancelled optimistic text to last persisted snapshot
    failUnpin = true;
    const gateBeforeUnpin = createDeferred();
    gates.push(gateBeforeUnpin);
    const step1 = store.updateCharacterAnchor(CHAR_NISA.id, { promptText: 'step1' });
    await Promise.resolve();
    const cancelledEdit = store.updateCharacterAnchor(CHAR_NISA.id, { promptText: 'cancelled-edit' });
    const failedUnpin = store.unpinCharacterAnchor(CHAR_NISA.id);
    gateBeforeUnpin.resolve();
    await Promise.all([step1, cancelledEdit]);
    await assert.rejects(() => failedUnpin, StorageError);
    assert.equal(store.state.anchors[CHAR_NISA.id].promptText, 'step1');

    // 3. Failed pin after cancelPendingPatch also rolls back cancelled optimistic text
    failPin = true;
    const gateBeforePin = createDeferred();
    gates.push(gateBeforePin);
    const step2 = store.updateCharacterAnchor(CHAR_NISA.id, { promptText: 'step2' });
    await Promise.resolve();
    const cancelledEdit2 = store.updateCharacterAnchor(CHAR_NISA.id, { promptText: 'cancelled-edit-2' });
    const failedPin = store.pinCharacterAnchor({ characterId: CHAR_NISA.id, blob: new Blob(['RIFF']) });
    gateBeforePin.resolve();
    await Promise.all([step2, cancelledEdit2]);
    await assert.rejects(() => failedPin, StorageError);
    assert.equal(store.state.anchors[CHAR_NISA.id].promptText, 'step2');
  });
});

function createMemoryStorage() {
  const entries = new Map();
  return {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, String(value)),
  };
}

test('claimSafeAutoReload and applyVersionCheckResult prevent loops and fall back to banner when busy', async () => {
  await withViteSsr(async vite => {
    const { claimSafeAutoReload, applyVersionCheckResult } = await vite.ssrLoadModule(
      '/src/presentation/hooks/useAppVersionCheck.js'
    );
    const storage = createMemoryStorage();
    let reloads = 0;
    let bannerVisible = false;
    const setUpdateAvailable = next => {
      bannerVisible = next;
    };
    const onReload = () => {
      reloads += 1;
    };

    // Ignore non-update checks
    assert.equal(
      applyVersionCheckResult({
        result: { hasUpdate: false, remoteBuildId: 'b1' },
        canAutoReload: true, storage, onReload, setUpdateAvailable,
      }),
      false
    );
    assert.equal(reloads, 0);
    assert.equal(bannerVisible, false);

    // Busy editor/generator defers reload and surfaces non-destructive banner
    assert.equal(
      applyVersionCheckResult({
        result: { hasUpdate: true, remoteBuildId: 'b2' },
        canAutoReload: false, storage, onReload, setUpdateAvailable,
      }),
      false
    );
    assert.equal(reloads, 0);
    assert.equal(bannerVisible, true);

    // Idle workspace auto-reloads once per remote build ID
    bannerVisible = false;
    assert.equal(
      applyVersionCheckResult({
        result: { hasUpdate: true, remoteBuildId: 'b2' },
        canAutoReload: true, storage, onReload, setUpdateAvailable,
      }),
      true
    );
    assert.equal(reloads, 1);
    assert.equal(bannerVisible, false);

    // Second idle check for same remote build ID refuses loop and falls back to banner
    assert.equal(claimSafeAutoReload(storage, 'b2'), false);
    assert.equal(
      applyVersionCheckResult({
        result: { hasUpdate: true, remoteBuildId: 'b2' },
        canAutoReload: true, storage, onReload, setUpdateAvailable,
      }),
      false
    );
    assert.equal(reloads, 1);
    assert.equal(bannerVisible, true);
  });
});

test('UpdateBanner SSR renders accessible prompt only when update is available', async () => {
  await withViteSsr(async vite => {
    const { UpdateBanner } = await vite.ssrLoadModule('/src/presentation/components/Studio.jsx');
    const hiddenHtml = renderToStaticMarkup(
      React.createElement(UpdateBanner, { visible: false, onReload() {} })
    );
    assert.equal(hiddenHtml, '');

    const visibleHtml = renderToStaticMarkup(
      React.createElement(UpdateBanner, { visible: true, onReload() {} })
    );
    assert.ok(visibleHtml.includes('id="app-update-banner"'));
    assert.ok(visibleHtml.includes('role="status"'));
    assert.ok(visibleHtml.includes('id="reload-app-button"'));
    assert.ok(visibleHtml.includes('A new Voice Studio update is ready.'));
    assert.ok(visibleHtml.includes('Reload now'));
  });
});

test('EngineAlertBanner SSR renders top offline alert only when engine is down', async () => {
  await withViteSsr(async vite => {
    const { EngineAlertBanner } = await vite.ssrLoadModule('/src/presentation/components/Studio.jsx');
    const onlineHtml = renderToStaticMarkup(
      React.createElement(EngineAlertBanner, {
        visible: false, reason: null, checking: false, onRetry() {}, onDismiss() {},
      })
    );
    assert.equal(onlineHtml, '');

    const offlineHtml = renderToStaticMarkup(
      React.createElement(EngineAlertBanner, {
        visible: true,
        reason: 'VoxCPM2 server on port 8808 is unreachable (HTTP 502).',
        checking: false,
        onRetry() {},
        onDismiss() {},
      })
    );
    assert.ok(offlineHtml.includes('id="engine-offline-banner"'));
    assert.ok(offlineHtml.includes('role="alert"'));
    assert.ok(offlineHtml.includes('VoxCPM2 offline'));
    assert.ok(offlineHtml.includes('VoxCPM2 server on port 8808 is unreachable (HTTP 502).'));
    assert.ok(offlineHtml.includes('id="retry-engine-check"'));
    assert.ok(offlineHtml.includes('id="dismiss-engine-alert"'));
  });
});

test('formatLibraryStatus formats concise storage capacity summary alongside character count', async () => {
  await withViteSsr(async vite => {
    const { formatLibraryStatus } = await vite.ssrLoadModule('/src/presentation/components/VoiceLibrary.jsx');
    assert.equal(formatLibraryStatus(12, null, null), '12 voice profiles');
    const summary = formatLibraryStatus(12, null, {
      storage: {
        usedBytes: 4.8 * 1024 * 1024,
        cacheEntriesCount: 12,
        maxCacheEntries: 100,
        volumeFreeBytes: 84.2 * 1024 * 1024 * 1024,
      },
      container: { rssBytes: 62 * 1024 * 1024 },
    });
    assert.equal(summary, '12 voice profiles · Storage 4.8 MB · 12/100 cached · 84.2 GB free · 62.0 MB RAM');
  });
});

test('Sidebar SSR exposes the dedicated voice workspace without embedding the quick-selection dialog', async () => {
  await withViteSsr(async vite => {
    const { Sidebar } = await vite.ssrLoadModule('/src/presentation/components/Sidebar.jsx');
    const html = renderToStaticMarkup(
      React.createElement(Sidebar, { activeWorkspace: 'subtitles', onSelectWorkspace() {} })
    );
    assert.ok(html.includes('id="nav-tts"'));
    assert.ok(html.includes('id="nav-subtitles"'));
    assert.ok(html.includes('id="nav-voices"'));
    assert.ok(html.includes('My Voices'));
    assert.ok(html.includes('Text to speech'));
    assert.ok(html.includes('Video to subtitle'));
    assert.equal(html.includes('id="open-voice-library"'), false);
  });
});

test('VideoSubtitleWorkspace SSR renders uploader, options, empty cue state, and export dock', async () => {
  await withViteSsr(async vite => {
    const { StudioProvider } = await vite.ssrLoadModule('/src/presentation/StudioContext.jsx');
    const { VideoSubtitleWorkspace } = await vite.ssrLoadModule('/src/presentation/components/VideoSubtitleWorkspace.jsx');
    const html = renderToStaticMarkup(
      React.createElement(
        StudioProvider,
        { services: createStubServices() },
        React.createElement(VideoSubtitleWorkspace, { notices: null, hidden: false, onSendToTts() {} })
      )
    );
    assert.ok(html.includes('id="subtitle-video-input"'));
    assert.ok(html.includes('id="subtitle-source-lang"'));
    assert.ok(html.includes('id="subtitle-speaker-count"'));
    assert.ok(html.includes('id="subtitle-detect-speakers"'));
    assert.ok(html.includes('class="subtitle-option-grid" data-columns="1"'));
    assert.ok(html.includes('id="subtitle-detect-speakers-label"'));
    assert.match(html, /id="subtitle-detect-speakers"[^>]*role="switch"[^>]*aria-labelledby="subtitle-detect-speakers-label"/);
    assert.match(html, /id="subtitle-include-speaker"[^>]*role="switch"[^>]*aria-labelledby="subtitle-include-speaker-label"/);
    assert.equal(html.includes('for="subtitle-detect-speakers"'), false);
    assert.equal(html.includes('for="subtitle-include-speaker"'), false);
    assert.ok(html.includes('id="subtitle-extract-btn"'));
    assert.ok(html.includes('aria-label="Guided subtitle workflow"'));
    assert.ok(html.includes('Step 1 of 5'));
    assert.ok(html.includes('Start with media or existing captions'));
    assert.ok(html.includes('Choose video or audio'));
    assert.ok(html.includes('Import existing captions (.srt/.vtt)'));
    assert.ok(html.includes('Continue to dubbing') === false, 'dubbing handoff is offered after subtitle cues exist');
    assert.ok(html.includes('id="subtitle-export-project-btn"'));
    assert.ok(html.includes('id="subtitle-send-tts-btn"'));
    assert.equal(html.includes('id="subtitle-project-select"'), false);
    assert.equal(html.includes('id="subtitle-burn-btn"'), false);
    assert.ok(html.includes('Export project'));
    assert.ok(html.includes('No subtitle cues yet'));
  });
});

test('ToastRegion and LiveStatusText SSR render accessible markup', async () => {
  await withViteSsr(async vite => {
    const { ToastRegion } = await vite.ssrLoadModule('/src/presentation/components/ToastRegion.jsx');
    const { LiveStatusText } = await vite.ssrLoadModule('/src/presentation/components/LiveStatusText.jsx');

    assert.equal(renderToStaticMarkup(React.createElement(ToastRegion, { toasts: [] })), '');

    const toastHtml = renderToStaticMarkup(
      React.createElement(ToastRegion, {
        toasts: [
          { id: 't1', kind: 'success', title: 'Speech ready', message: 'Audio generated in 1.2s.' },
          { id: 't2', kind: 'error', title: 'Extraction failed', message: 'Service offline.' },
        ],
        onDismiss() {},
      })
    );
    assert.ok(toastHtml.includes('id="studio-toast-region"'));
    assert.ok(toastHtml.includes('role="status"'));
    assert.ok(toastHtml.includes('role="alert"'));
    assert.ok(toastHtml.includes('Speech ready'));
    assert.ok(toastHtml.includes('Extraction failed'));

    const statusHtml = renderToStaticMarkup(
      React.createElement(LiveStatusText, {
        id: 'st',
        status: { message: 'Done', error: false },
        busyStartedAt: 1000,
        busyMessage: 'Working',
      })
    );
    assert.ok(statusHtml.includes('Working ('));
  });
});

test('createCharacterActionHandlers wires invalid TTS reference sample errors to toast and sound unlock', async () => {
  await withViteSsr(async vite => {
    const { createCharacterActionHandlers } = await vite.ssrLoadModule('/src/presentation/hooks/useCharacterActions.js');
    const { ValidationError } = await vite.ssrLoadModule('/src/domain/errors.js');
    const statuses = [];
    const notices = [];
    let unlocks = 0;

    const handlers = createCharacterActionHandlers({
      activeCharacter: CHAR_NISA,
      library: { allVoices: BUILT_IN_VOICES },
      anchorApi: { pinCharacterAnchor: async () => { throw new Error('Should not pin invalid sample'); } },
      lockReferenceAudio: {
        execute: async () => {
          throw new ValidationError('The selected file does not appear to be valid audio.', 'referenceAudio', 'INVALID_AUDIO_CONTENT');
        },
      },
      logger: { error() {} },
      uploadedRefsRef: { current: {} },
      rerolledIdsRef: { current: new Set() },
      onStatus: next => statuses.push(next),
      onNotify: notice => notices.push(notice),
      onUnlockSound: () => { unlocks += 1; },
    });

    await handlers.handleUploadSample(new File(['not-audio'], 'fake.mp3', { type: 'audio/mpeg' }));
    assert.equal(unlocks, 1);
    assert.deepEqual(statuses, [{ message: 'The selected file does not appear to be valid audio.', error: true }]);
    assert.deepEqual(notices, [{
      kind: 'error',
      title: 'Invalid audio file',
      message: 'The selected file does not appear to be valid audio.',
    }]);
  });
});

test('buildExtractSummary pluralizes segment count cleanly and resolveTranslationFlags honors sticky translation flag', async () => {
  await withViteSsr(async vite => {
    const { buildExtractSummary, resolveTranslationFlags } = await vite.ssrLoadModule('/src/presentation/hooks/useVideoSubtitles.js');
    assert.equal(buildExtractSummary(1, 1, '0.8'), 'Extracted 1 subtitle segment in 0.8s.');
    assert.equal(buildExtractSummary(1, 2, '1.4'), 'Extracted 1 subtitle segment (2 speakers) in 1.4s.');
    assert.equal(buildExtractSummary(0, 0, '0.2'), 'Extracted 0 subtitle segments in 0.2s.');
    assert.equal(buildExtractSummary(4, 3, '2.1'), 'Extracted 4 subtitle segments (3 speakers) in 2.1s.');

    assert.deepEqual(resolveTranslationFlags(true, 'translated'), { hasTranslated: true, bilingual: false, useTranslation: true });
    assert.deepEqual(resolveTranslationFlags(true, 'bilingual'), { hasTranslated: true, bilingual: true, useTranslation: true });
    assert.deepEqual(resolveTranslationFlags(true, 'original'), { hasTranslated: true, bilingual: false, useTranslation: false });
    assert.deepEqual(resolveTranslationFlags(false, 'translated'), { hasTranslated: false, bilingual: false, useTranslation: false });

    const { StudioProvider } = await vite.ssrLoadModule('/src/presentation/StudioContext.jsx');
    const { VideoSubtitleWorkspace } = await vite.ssrLoadModule('/src/presentation/components/VideoSubtitleWorkspace.jsx');
    const subHtml = renderToStaticMarkup(
      React.createElement(StudioProvider, { services: createStubServices() }, React.createElement(VideoSubtitleWorkspace, { notices: null }))
    );
    assert.ok(subHtml.includes('id="subtitle-source-lang"'));
    assert.ok(subHtml.includes('id="subtitle-auto-translate"'));
    assert.ok(subHtml.includes('<optgroup label="Popular">'));
    assert.ok(subHtml.includes('<optgroup label="All languages (A–Z)">'));
    assert.ok(subHtml.includes('value="yue"'));
    assert.ok(subHtml.includes('value="yo"'));

    const { DubbingWorkflowGuide } = await vite.ssrLoadModule('/src/presentation/components/DubbingWorkflowGuide.jsx');
    const narrationHtml = renderToStaticMarkup(React.createElement(DubbingWorkflowGuide, {
      hasVideo: true,
      hasMediaJob: true,
      segmentCount: 2,
      eligibleVoiceCount: 2,
      readyVoiceCount: 0,
      selectedCount: 2,
      canTranslate: true,
      targetLanguageLabel: 'Khmer',
      onGenerateNarration() {},
      onTranslate() {},
    }));
    assert.ok(narrationHtml.includes('Step 5: Narration (Current)'));
    assert.ok(narrationHtml.includes('id="subtitle-workflow-action"'));
    assert.ok(narrationHtml.includes('Generate narration'));

    const translationHtml = renderToStaticMarkup(React.createElement(DubbingWorkflowGuide, {
      hasVideo: true,
      hasMediaJob: true,
      segmentCount: 2,
      speechMode: 'translated',
      missingTranslationCount: 2,
      eligibleVoiceCount: 2,
      canTranslate: true,
      targetLanguageLabel: 'Khmer',
      onTranslate() {},
    }));
    assert.ok(translationHtml.includes('Step 3: Language (Current)'));
    assert.ok(translationHtml.includes('Translate or retry Khmer'));
    assert.ok(translationHtml.includes('Translate missing cues'));

    const exportHtml = renderToStaticMarkup(React.createElement(DubbingWorkflowGuide, {
      hasVideo: true,
      hasMediaJob: true,
      segmentCount: 2,
      eligibleVoiceCount: 2,
      readyVoiceCount: 2,
      selectedCount: 2,
      canExport: true,
      onOpenExport() {},
    }));
    assert.ok(exportHtml.includes('Step 7: Preview &amp; export (Current)'));
    assert.ok(exportHtml.includes('Preview &amp; export'));
  });
});

test('studio.css keeps toasts off top toolbar and configures independent scroll + bottom breathing room for left subtitle pane', async () => {
  const { readFile } = await import('node:fs/promises');
  const css = await readFile(path.join(WEB_ROOT, 'src/presentation/styles/studio.css'), 'utf8');

  const desktopToastMatch = css.match(/\.studio-toast-region\s*\{([^}]+)\}/);
  assert.ok(desktopToastMatch);
  assert.match(desktopToastMatch[1], /bottom:\s*108px/);
  assert.doesNotMatch(desktopToastMatch[1], /\btop\s*:/);

  const wrappedDockToastSection = css.slice(css.indexOf('@media (max-width: 1320px)'), css.lastIndexOf('@media (max-width: 860px)'));
  assert.match(wrappedDockToastSection, /\.studio-toast-region\s*\{[^}]*bottom:\s*148px/);
  assert.match(css, /\.subtitle-tts-speaker-wrap select\s*\{[^}]*max-width:\s*180px/);

  const firstMobileSectionStart = css.indexOf('@media (max-width: 640px)');
  const secondMobileSectionStart = css.indexOf('@media (max-width: 640px)', firstMobileSectionStart + 1);
  const mobileToolbarSection = css.slice(firstMobileSectionStart, secondMobileSectionStart);
  const mobileToastMatch = css.match(/\.studio-toast-region\s*\{([^}]*top:\s*calc\(114px[^}]+)\}/);
  assert.ok(mobileToastMatch);
  assert.match(mobileToastMatch[1], /bottom:\s*auto/);
  assert.match(mobileToastMatch[1], /top:\s*calc\(114px/);
  assert.match(mobileToolbarSection, /\.subtitle-workspace \.studio-toolbar\s*\{[^}]*flex-direction:\s*column/);
  assert.match(mobileToolbarSection, /\.subtitle-workspace \.toolbar-actions\s*\{[^}]*display:\s*grid/);
  assert.match(mobileToolbarSection, /\.subtitle-workspace #subtitle-terminology-btn\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/);
  assert.match(css, /\.subtitle-left-pane,\s*\.subtitle-right-pane\s*\{[^}]*flex:\s*0\s+0\s+auto/);
  assert.match(css, /\.subtitle-left-pane,\s*\.subtitle-right-pane\s*\{[^}]*min-height:\s*auto/);
  assert.match(css, /\.subtitle-tts-speaker-wrap select\s*\{[^}]*max-width:\s*none/);

  const subtitleGridMatch = css.match(/\.subtitle-grid\s*\{([^}]+)\}/);
  assert.ok(subtitleGridMatch);
  assert.match(subtitleGridMatch[1], /grid-template-rows:\s*minmax\(0,\s*1fr\)/);
  assert.match(subtitleGridMatch[1], /overflow:\s*hidden/);

  const tabletSection = css.slice(css.lastIndexOf('@media (max-width: 860px)'));
  const tabletNavigationSection = css.slice(css.indexOf('@media (max-width: 1024px)'), firstMobileSectionStart);
  assert.match(tabletNavigationSection, /\.studio-sidebar\s*\{[^}]*position:\s*absolute/);
  assert.match(tabletNavigationSection, /\.studio-sidebar-backdrop\s*\{[^}]*inset:\s*0/);
  assert.match(tabletNavigationSection, /\.studio-page \.workspace-nav\s*\{[^}]*min-height:\s*44px/);
  assert.match(css, /@media \(width > 1024px\)/);
  assert.match(css, /\.subtitle-grid\s*\{[^}]*grid-template-rows:\s*auto/);
  assert.match(css, /\.subtitle-left-pane,\s*\.subtitle-right-pane\s*\{[^}]*min-height:\s*auto/);

  const leftPaneMatch = css.match(/\.subtitle-left-pane\s*\{([^}]+)\}/);
  assert.ok(leftPaneMatch);
  assert.match(leftPaneMatch[1], /min-height:\s*0/);
  assert.match(leftPaneMatch[1], /overflow-y:\s*auto/);
  assert.match(css, /\.subtitle-left-pane\s*>\s*\*\s*\{[^}]*flex-shrink:\s*0/);
  assert.match(css, /\.subtitle-left-pane::after\s*\{[^}]*flex:\s*0\s+0\s+10px/);

  // Video-to-subtitle option grid expands full-width when Detect speakers is off and uses grouped switch-only setting card rows
  const optionGridMatch = css.match(/\.subtitle-option-grid\s*\{([^}]+)\}/);
  assert.ok(optionGridMatch);
  assert.match(optionGridMatch[1], /grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(css, /\.subtitle-option-grid\[data-columns="2"\]\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(css, /\.subtitle-option-grid,\s*\.subtitle-option-grid\[data-columns="2"\]\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(css, /\.subtitle-style-presets\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(css, /\.subtitle-style-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);

  const toggleCardMatch = css.match(/\.field-row-toggles\s*\{([^}]+)\}/);
  assert.ok(toggleCardMatch);
  assert.match(toggleCardMatch[1], /border:\s*1px solid var\(--line\)/);
  assert.match(toggleCardMatch[1], /border-radius:\s*10px/);
  assert.match(toggleCardMatch[1], /background:\s*var\(--control\)/);

  const toggleRowMatch = css.match(/\.subtitle-toggle-row\s*\{([^}]+)\}/);
  assert.ok(toggleRowMatch);
  assert.match(toggleRowMatch[1], /user-select:\s*none/);
  assert.match(toggleRowMatch[1], /cursor:\s*default/);
  assert.match(css, /\.subtitle-toggle-row:not\(\[hidden\]\)\s*~\s*\.subtitle-toggle-row:not\(\[hidden\]\)\s*\{[^}]*border-top:\s*1px solid var\(--line\)/);

  const toggleLabelMatch = css.match(/(?:^|\n)\.subtitle-toggle-label\s*\{([^}]+)\}/);
  assert.ok(toggleLabelMatch);
  assert.match(toggleLabelMatch[1], /user-select:\s*none/);
  assert.match(toggleLabelMatch[1], /cursor:\s*default/);

  const switchMatch = css.match(/\.subtitle-switch\s*\{([^}]+)\}/);
  assert.ok(switchMatch);
  assert.match(switchMatch[1], /cursor:\s*pointer/);
  assert.match(css, /\.subtitle-switch:checked:not\(:disabled\):hover\s*\{/);

  const mobileOnlySection = css;
  assert.match(mobileOnlySection, /\.subtitle-switch\s*\{[^}]*width:\s*42px/);
  assert.match(mobileOnlySection, /\.subtitle-switch\s*\{[^}]*height:\s*24px/);
  assert.match(mobileOnlySection, /\.subtitle-switch:not\(:disabled\)::before\s*\{[^}]*inset:\s*-11px -8px/);

  const coarseSection = css.slice(css.lastIndexOf('@media (pointer: coarse)'));
  assert.match(coarseSection, /\.subtitle-toggle-row\s*\{[^}]*min-height:\s*46px/);
  assert.match(coarseSection, /\.subtitle-switch\s*\{[^}]*width:\s*42px/);
  assert.match(coarseSection, /\.subtitle-switch:not\(:disabled\)::before\s*\{[^}]*inset:\s*-11px -8px/);
});
