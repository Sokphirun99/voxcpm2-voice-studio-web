# Voice Studio · VoxCPM2 — Open-Source AI Voice & Media Pipeline Roadmap (V4)

**Document:** Technical Architecture & Phased Open-Source Upgrade Roadmap (V4)  
**Status:** Proposed — ready for phased implementation  
**Repository:** `Sokphirun99/voxcpm2-voice-studio-web`  
**Integration branch:** `stage-phirun`  
**Baseline commit:** `5bec1d7` (plus clean-UI presentation pass)  
**Target:** Local-first, offline Apple Silicon AI Voice Cloning, Auto-Subtitle, Video Detection & Dubbing Studio  
**Document date:** 2026-12-14

> **Core Constraints (from `AGENTS.md`):**
> - Keep `engine/` as an **untouched upstream clone** of `OpenBMB/VoxCPM` (`origin/main`). Never edit files inside `engine/`.
> - Keep all existing `media/` (`8810`) and `web/` (`8087`) HTTP contracts strictly backwards-compatible.
> - Prioritize **offline-first Apple Silicon (MPS / MLX / ONNX CoreML)** execution, high **Khmer + English** fidelity, and zero cloud lock-in.

---

## Contents

1. [Executive Summary & Benchmark Findings](#1-executive-summary--benchmark-findings)
2. [Current System Audit & Gap Analysis](#2-current-system-audit--gap-analysis)
3. [Target V4 Offline Pipeline Architecture](#3-target-v4-offline-pipeline-architecture)
4. [Phased Implementation Roadmap](#4-phased-implementation-roadmap)
   - [Phase A — Neural VAD & Video Scene-Cut Subtitle Snapping](#phase-a--neural-vad--video-scene-cut-subtitle-snapping)
   - [Phase B — Studio-Grade Dubbing (Vocal/BGM Separation & Pitch-Preserving Timing)](#phase-b--studio-grade-dubbing-vocalbgm-separation--pitch-preserving-timing)
   - [Phase C — Video Hardsub OCR Detection & Context-Aware Local LLM Translation](#phase-c--video-hardsub-ocr-detection--context-aware-local-llm-translation)
   - [Phase D — Word-Level Forced Alignment & Multi-Engine MLX TTS Adapter](#phase-d--word-level-forced-alignment--multi-engine-mlx-tts-adapter)
5. [Khmer-Specific Open-Source Model Watchlist](#5-khmer-specific-open-source-model-watchlist)
6. [API Compatibility, Caching & Quality Gates](#6-api-compatibility-caching--quality-gates)
7. [Risks & Open Decisions](#7-risks--open-decisions)

---

## 1. Executive Summary & Benchmark Findings

Live open-source ecosystem research across leading local TTS/voice-cloning stacks (**VoxCPM2**, **Qwen3-TTS**, **IndexTTS2 / 2.5**, **CosyVoice2/3**, **Fish Speech**, **rapid-mlx**) and leading video auto-subtitle/dubbing suites (**VideoLingo**, **pyVideoTrans**, **OpenCreator / KrillinAI**, **SoniTranslate**, **WhisperX**, **RapidVideOCR**) shows:

1. **Our primary TTS engine (VoxCPM2) is already best-in-class for our core requirements:** Native `48 kHz` audio, tokenizer-free architecture, Voice Design + zero-shot cloning, permissive open licensing, and native Khmer support with active community LoRA fine-tunes. **Do not replace VoxCPM2**—accelerate and complement it via an adapter layer.
2. **Our biggest quality & reliability leaps live in `media/` (pre-ASR, video detection, translation, and dubbing audio engineering):**
   - Replacing heuristic RMS energy VAD with neural **Silero VAD** (inside our existing `sherpa-onnx` runtime).
   - Adding **video scene-cut detection** (`FFmpeg scdet`) to snap subtitle cue boundaries cleanly to shot transitions.
   - Adding **vocal/BGM stem separation** (**Demucs v4** / optional **BS-RoFormer**) so dubbing preserves original music & SFX while giving ASR and voice cloning noise-free dialogue.
   - Upgrading dubbing cue fitting from basic `atempo` to **pitch-preserving Rubber Band** (`librubberband` / phase vocoder).
   - Adding **burned-in subtitle detection (Hardsub OCR)** via **RapidOCR** (ONNX Runtime + Apple CoreML) for extracting/translating on-screen video text.
   - Adding **context-aware local LLM translation** (VideoLingo pattern using MLX/GGUF **Qwen3** or **TranslateGemma**) alongside `NLLB-200` as a fast offline fallback.

---

## 2. Current System Audit & Gap Analysis

| Subsystem | Current Implementation | Observed Limitation | V4 Open-Source Upgrade | Priority |
| :--- | :--- | :--- | :--- | :--- |
| **Speech Detection (VAD)** | RMS energy threshold (`_detect_vad_turns` in `media/asr.py`) | Music, ambient noise, and low-volume breaths trigger false segments or clip phrase edges. | **Silero VAD** ONNX via existing `sherpa-onnx==1.13.8` | **P0 (Phase A)** |
| **Video Scene Detection** | None (`media/video_io.py` only probes dimensions/duration/rotation) | Subtitles routinely linger `100–350 ms` across shot cuts, looking amateurish. | **FFmpeg `scdet`** shot-boundary detector + cue snapping in `media/subtitles.py` | **P0 (Phase A)** |
| **Vocal / BGM Separation** | GTCRN speech denoiser for diarization only (`media/diarizer.py`) | Dubbing ducks/mutes the entire original audio track (`_build_original_audio_filter` in `media/video_io.py`), losing background music and SFX; loud BGM degrades ASR & speaker reference extraction. | **Demucs v4 (`htdemucs`)** two-stem (`vocals` / `no_vocals`) separation (optional **BS-RoFormer** tier) | **P1 (Phase B)** |
| **Dubbing Duration Fit** | FFmpeg `atempo` (`_compute_clip_atempo` in `media/video_io.py`) | Noticeable robotic/metallic artifacts when fitting expanded Khmer/English translations (`>1.25×` speed). | **FFmpeg `rubberband`** pitch-preserving time-stretch (fallback to `atempo` when filter absent) | **P1 (Phase B)** |
| **Hardsub / Video Text Detection** | None | Cannot detect or extract burned-in subtitles from videos with muted/foreign audio or existing hardsubs. | **RapidOCR** (PP-OCR ONNX Runtime + CoreML) frame-diff extractor (`POST /detect-hardsubs`) | **P2 (Phase C)** |
| **Subtitle Translation** | Line-by-line `facebook/nllb-200-distilled-600M` (`media/translator.py`) | Loses cross-line context, pronouns, and conversational idiom; stiff phrasing in Khmer↔English. | Optional **local MLX LLM translator** (whole-transcript context + terminology glossary) with `NLLB-200` fallback | **P2 (Phase C)** |
| **Word Timestamps & Splitting** | Turn/segment-level timestamps (`media/asr.py`, `_split_words_by_speaker` in `media/subtitles.py`) | Coarse cue splits on long turns; no karaoke/word-level highlight precision for Khmer. | **WhisperX / CTC forced alignment** & pause-aware Netflix-style cue splitting | **P3 (Phase D)** |
| **TTS Engine & Speed** | Upstream `engine/` VoxCPM2 (PyTorch MPS `float32`) | High memory footprint and slower latency on Mac laptops; no native token-duration control for dubbing. | Pluggable TTS gateway port in `web/src/domain/ports.js` keeping **VoxCPM2** default + optional local **Qwen3-TTS (MLX)** / **IndexTTS2** | **P3 (Phase D)** |

---

## 3. Target V4 Offline Pipeline Architecture

```mermaid
flowchart TD
  Video["Video / Audio Input (.mp4, .mkv, .wav)"] --> Probe["FFmpeg Probe + Audio Demux (media/video_io.py)"]
  Video --> SceneCut["Phase A: FFmpeg scdet Shot Detection"]
  Video --> HardsubOCR["Phase C (Optional): RapidOCR Hardsub Extractor (ONNX CoreML)"]

  Probe --> VocalSep["Phase B (Optional): Demucs v4 Vocal Separation"]
  VocalSep -->|"Vocals Stem"| SileroVAD["Phase A: Silero VAD (sherpa-onnx)"]
  VocalSep -->|"BGM / SFX Stem"| StemMix["Dubbing Stem Mixer & Sidechain Ducking"]

  SileroVAD --> ASR["ASR + Diarization (mlx-whisper / Qwen3-ASR-Khmer / Pyannote + CAM++)"]
  ASR --> Align["Phase D: Forced Word Alignment & Pause-Aware Splitting"]
  SceneCut --> CueSnap["Subtitle Shot-Boundary Snapping (media/subtitles.py)"]
  Align --> CueSnap
  HardsubOCR --> CueSnap

  CueSnap --> Translate["Phase C: Context-Aware MLX LLM or NLLB-200 + Terminology"]
  Translate --> TTSGateway["Phase D: Pluggable TTS Port (VoxCPM2 Default / Qwen3-TTS MLX / IndexTTS2)"]
  TTSGateway --> TimeFit["Phase B: Rubber Band Pitch-Preserving Duration Fit"]
  TimeFit --> StemMix
  StemMix --> Mux["FFmpeg Final MP4 Mux + libass Burn-In"]
```

---

## 4. Phased Implementation Roadmap

### Phase A — Neural VAD & Video Scene-Cut Subtitle Snapping

**Goal:** Immediately improve subtitle boundary accuracy, music/noise rejection, and visual broadcast polish with **zero new heavy ML frameworks**.

#### A.1 Silero VAD via `sherpa-onnx`
- **Target files:**
  - New `media/vad.py`: downloads/caches `silero_vad.onnx` (~2 MB) atomically in `~/.cache/voxcpm-media/vad/` (reusing atomic download & integrity conventions from `media/diarizer.py`), wraps `sherpa_onnx.VoiceActivityDetector`, exposes `detect_speech_turns(audio, *, sample_rate=16000, min_speech_sec=0.25, min_silence_sec=0.35, max_speech_sec=14.0) -> list[SpeakerTurn]`.
  - Update `media/asr.py`: call `detect_speech_turns` inside `_build_fallback_turns` / `prepare_speech_turns`, falling back to `_detect_vad_turns` (RMS energy) only if the ONNX model is unavailable offline.
  - Update `media/model_cache.py` and `media/server.py` (`GET /health`): expose `vadModel` and `vadReady` status without breaking existing fields.
- **Dependencies:** None new (`sherpa-onnx==1.13.8` already installed).

#### A.2 Video Scene-Cut Detection & Cue Snapping
- **Target files:**
  - Update `media/video_io.py`: add `detect_scene_cuts(video_path, *, threshold=0.35, ffmpeg_bin=None) -> list[float]` using FFmpeg `scdet=t=10` (or `select='gt(scene,0.35)',showinfo`) with strict timeout and non-fatal empty-list fallback for audio-only files.
  - Update `media/subtitles.py`: add pure function `snap_segments_to_scene_cuts(segments, scene_cuts, *, snap_window_sec=0.25, min_cue_sec=0.5) -> list[SubtitleSegment]` that pulls cue ends just before a shot cut (2-frame / `~80 ms` pad) or snaps cue starts onto the cut without introducing overlaps.
  - Update `media/server.py`: accept optional `snap_scene_cuts: bool = True` form field on `POST /transcribe` (backwards-compatible default) and return `sceneCuts: list[float]` in the response metadata so the timeline UI can render shot markers later.

#### A.3 Phase A Acceptance Criteria
- Unit tests (`media/tests/test_vad.py`, `media/tests/test_scene_cuts.py`) verify:
  - Silero VAD rejects synthetic steady noise/music beds where RMS VAD previously triggered false turns, and gracefully falls back when offline without cache.
  - Scene-cut snapping never produces negative durations, inverted timestamps, or overlapping cues.
- Processing overhead: `< 1.5 s` for a 5-minute 1080p video on Apple Silicon.

---

### Phase B — Studio-Grade Dubbing (Vocal/BGM Separation & Pitch-Preserving Timing)

**Goal:** Upgrade video dubbing from "duck entire original audio" to broadcast-grade stem preservation (keep BGM & SFX, replace only voices) and natural-sounding cue time fitting.

#### B.1 Optional Demucs v4 Vocal / BGM Stem Separation
- **Target files:**
  - New `media/vocal_separator.py`: wraps `htdemucs` (`--two-stems=vocals`, MPS-accelerated with CPU fallback) producing cached `vocals.wav` and `no_vocals.wav` inside `MediaJobPaths` per job.
  - Update `media/server.py`:
    - Add optional `separate_vocals: bool = False` flag to `POST /transcribe` (feeds `vocals.wav` to ASR & diarization, caches `no_vocals.wav` for downstream dubbing).
    - Update `POST /dub` (or dubbing mix endpoint) to accept `originalAudioSource: "full" | "bgm_stem"` so when `no_vocals.wav` exists for the `jobId`, dubbed clips mix over the **clean music/SFX bed** instead of ducking original speech!
  - Update `media/cleanup_cache.py` and `media/model_cache.py`: register Demucs cache path and readiness check so `Models & Setup` reports its cached status.
- **Optional Pro Tier:** Support `audio-separator` (`BS-RoFormer`) behind the same `VocalSeparator` protocol for heavy music mixes.

#### B.2 Pitch-Preserving Duration Control (`librubberband`)
- **Target files:**
  - Update `media/video_io.py`:
    - Add `check_rubberband_support(ffmpeg_bin) -> bool` (cached probe of `ffmpeg -filters`).
    - Enhance `_build_dub_clip_filter` to use `rubberband=tempo=<ratio>:pitch=1.0:formant=preserved` when `ratio` is within safe human bounds (`0.78–1.35×`) and `rubberband` is available, with automatic fallback to `_compute_clip_atempo`.
- **Target UI (`web/`):**
  - Expose an opt-in **"Preserve background music (Vocal separation)"** toggle in `VideoSubtitleWorkspace` / `SubtitleSettingsForm` with clear offline cache status badge.

#### B.3 Phase B Acceptance Criteria
- Dubbed output with `bgm_stem` preserves original instrumental music while reducing original dialogue bleed by `≥ 18 dB`.
- Pitch-preserving duration stretch passes `media/tests/test_video_io.py` for both `rubberband`-enabled and `atempo`-fallback FFmpeg builds.

---

### Phase C — Video Hardsub OCR Detection & Context-Aware Local LLM Translation

**Goal:** Enable extracting burned-in subtitles from videos and upgrade subtitle translation from literal line-by-line NMT to context-aware, glossary-enforced localization (VideoLingo pattern).

#### C.1 Burned-In Subtitle Detection (Hardsub OCR)
- **Target files:**
  - New `media/hardsub_ocr.py`:
    - Samples frames (default `2 fps` or scene-aware keyframes) cropped to configurable bottom/top ROI (`roi: { yStart: 0.72, yEnd: 0.98 }`).
    - Runs frame-difference gating (skips unchanged regions) before invoking **RapidOCR** (`rapidocr-onnxruntime` using Apple **CoreML** execution provider).
    - Deduplicates consecutive identical/near-identical OCR frames (Levenshtein / normalized CER threshold) into timed `SubtitleSegment` cues.
  - Update `media/server.py`: add `POST /detect-hardsubs` (`file`, `roi`, `sample_fps`, `language`) returning the **exact same cue envelope** (`{ jobId, language, speakers, segments, isAudioOnly, videoSize, assColorMap }`) so `VideoSubtitleWorkspace` edits, translates, and dubs OCR-extracted cues seamlessly!
- **Web integration (`web/`):**
  - Add `"Detect burned-in subtitles (OCR)"` mode option in `VideoSubtitleWorkspace` + `mediaSubtitleGateway.js` (keeping existing `/transcribe` path untouched).
  - Add allowlist entry for `/media_api/detect-hardsubs` in `web/vite.config.js` and `web/nginx.conf`.

#### C.2 Context-Aware Local LLM Translation (VideoLingo Pattern)
- **Target files:**
  - Update `media/translator.py`:
    - Introduce `SubtitleTranslator` protocol with two implementations:
      1. `LocalNllbTranslator` (existing `facebook/nllb-200-distilled-600M` — default fast offline baseline).
      2. `LocalContextLlmTranslator` (optional local **MLX-LM** / OpenAI-compatible local endpoint such as `mlx_lm.server` or Ollama running **Qwen3** / **TranslateGemma**).
    - Context-aware batching: sends sliding windows (`12–20` cues + 2-cue lookbehind/lookahead + project terminology glossary + target reading-speed hint) with strict structured JSON alignment verification so cue counts never drift.
    - Automatic per-batch fallback to `LocalNllbTranslator` on timeout, schema mismatch, or missing local LLM model.
- **Target UI (`web/`):**
  - Add translation engine selector (`Fast Offline NLLB` vs `Context-Aware Local LLM`) in `SubtitleSettingsForm` and display readiness in `ModelsSetupWorkspace`.

#### C.3 Phase C Acceptance Criteria
- Hardsub OCR accurately recovers timed cues on a 1080p test fixture at `≥ 3×` realtime on Apple Silicon with zero cloud calls.
- Context-aware translator preserves exact cue count (`len(output) == len(input)`), enforces terminology glossary entries, and falls back deterministically to NLLB on malformed LLM output.

---

### Phase D — Word-Level Forced Alignment & Multi-Engine MLX TTS Adapter

**Goal:** Deliver broadcast/karaoke word-level timing precision and unlock Apple Silicon MLX speed + optional specialized TTS engines without touching `engine/`.

#### D.1 Word-Level Forced Alignment & Natural Cue Splitting
- **Target files:**
  - New `media/aligner.py`: optional CTC/phoneme forced alignment (`WhisperX` / `wav2vec2` alignment or `mlx-whisper` `word_timestamps=True` + Khmer grapheme-cluster duration distribution) producing `words: [{ start, end, text }]` per `SubtitleSegment`.
  - Update `media/subtitles.py`: add pause-aware cue splitter (respecting max visual chars, max CPS, and natural pause gaps) and optional ASS `\k` karaoke highlight export.

#### D.2 Pluggable Local TTS Engine Gateway (MLX Ready)
- **Architectural principle:** Keep `engine/` (`OpenBMB/VoxCPM`) untouched. Abstract synthesis behind the existing `speechGateway` port in `web/src/domain/ports.js` and a lightweight local engine router (or optional sidecar):
  - **Primary (Default):** **VoxCPM2** (`8808`) — best overall `48 kHz` quality, Voice Design, and native Khmer support.
  - **Optional MLX Fast Engine:** **Qwen3-TTS (`0.6B` / `1.7B` MLX, Apache 2.0)** via OpenAI-compatible local MLX server (`rapid-mlx` / `mlx-serve`) for ultra-low RAM (~2–3 GB) and rapid English/multilingual drafts on MacBooks.
  - **Optional Dubbing-Timed Engine:** **IndexTTS2 / IndexTTS-2.5** for exact token-duration-controlled video dubbing when matching tight lip/scene timings.

#### D.3 Phase D Acceptance Criteria
- Zero regression to the 10-argument Gradio `/generate` contract in `web/src/data/gradioSpeechGateway.js`.
- Engine capability negotiation advertises supported features (`sampleRate`, `supportsVoiceDesign`, `supportsDurationTarget`, `languages`) cleanly to the UI.

---

## 5. Khmer-Specific Open-Source Model Watchlist

Models identified during 2026 Hugging Face research to benchmark offline against our current Khmer stack (`seanghay/Qwen3-ASR-0.6B-Khmer`, `seanghay/whisper-small-khmer-v2`, `openbmb/VoxCPM2`):

| Category | Model / Repo | Why Track / Benchmark |
| :--- | :--- | :--- |
| **Khmer ASR** | `Nukthean/krama-asr-khmer` | Multi-domain Khmer ASR built on Google speech tower (`embeddinggemma-2`); optimized for offline CPU/GPU/browser. |
| **Khmer ASR** | `muyleanging/Sota-ASR-Khmer` | Lightweight Conformer trained from scratch on 1,500+ hrs Khmer with native ONNX export (fast edge verifier candidate). |
| **Khmer TTS / Cloning** | `Mariya987/VoxCPM2-khmer-DDD-LoRA` | Community Khmer LoRA adapter for our exact VoxCPM2 base model—test for pronunciation/accent fidelity gains. |
| **Khmer TTS Dataset / Norm** | `Panhapich/khmer-tts-processed` & F5-TTS Khmer pipelines | Reference Khmer number/date/currency normalization rules to cross-check against `web/src/domain/khmerText.js` and `media/khmer_orthography.py`. |

---

## 6. API Compatibility, Caching & Quality Gates

1. **Backwards-Compatible API Evolution:**
   - All new flags on `POST /transcribe`, `POST /translate`, and `POST /dub` MUST have safe defaults matching current behavior.
   - New endpoints (e.g., `POST /detect-hardsubs`) MUST be explicitly added to both `web/vite.config.js` and `web/nginx.conf` allowlists and covered by allowlist regression tests.
2. **Offline Model Cache Hygiene:**
   - Every new downloadable model MUST be registered in `media/model_cache.py` (for `Models & Setup` readiness reporting) and `media/cleanup_cache.py` (`ACTIVE_PROJECT_REPOS` / ONNX cache allowlist) so cleanup scripts never delete active weights.
   - Pin all new Python packages in `media/pyproject.toml` / `media/uv.lock` while preserving the `--no-deps` installation rule for `qwen-asr==0.0.6` documented in `AGENTS.md`.
3. **Mandatory Release Gate per Phase:**
   - `media/.venv/bin/pytest -v media/tests`
   - `cd web && npm test && npm run lint && npm run check:architecture && npm run build`
   - Live smoke verification via `./studio.sh status` + end-to-end audio/video export test.

---

## 7. Risks & Open Decisions

| Risk / Decision | Impact | Mitigation |
| :--- | :--- | :--- |
| **Apple Silicon Unified Memory Pressure** | Running VoxCPM2 + Demucs + local LLM simultaneously can exceed 16 GB unified RAM. | Lazy-load and explicitly unload/release MPS/MLX caches between pipeline stages (transcribe -> separate -> translate -> dub), with configurable memory profiles (`16 GB` vs `32+ GB`). |
| **Khmer Hardsub OCR Accuracy** | Standard PP-OCR models are strongest on Latin/CJK; Khmer stacked subscripts (coeng) require verifying Khmer recognition pack accuracy. | Benchmark RapidOCR multilingual/Khmer recognition models on real Khmer YouTube/TV hardsub frames before enabling Khmer OCR by default; allow switching OCR language pack. |
| **Dependency Drift with `qwen-asr==0.0.6`** | Adding `demucs` or `mlx-lm` could conflict with `torch==2.15.0` / `transformers==4.57.6`. | Isolate optional heavy packages in optional dependency groups (`[project.optional-dependencies]`) or verify in a clean `uv` lockfile before merging. |
| **Rollback Safety** | Any phase regression breaks offline video production. | Every phase ships behind a feature flag / optional parameter with deterministic fallback to the current verified pipeline. |
