/**
 * @fileoverview Shared PCM and WAV format validation rules.
 */

import { SynthesisError } from './errors.js';

export const EXPECTED_AUDIO_FORMAT = 1;
export const EXPECTED_BITS_PER_SAMPLE = 16;

/** Validates PCM encoding and bit depth of parsed WAV format metadata. */
export function assertPcmFormat(info, index) {
  if (info.audioFormat !== EXPECTED_AUDIO_FORMAT) {
    throw new SynthesisError(`Segment #${index + 1} is not PCM audio.`, { code: 'WAV_FORMAT_MISMATCH' });
  }
  if (info.bitsPerSample !== EXPECTED_BITS_PER_SAMPLE) {
    throw new SynthesisError(
      `Segment #${index + 1} has unsupported bit depth: expected ${EXPECTED_BITS_PER_SAMPLE}-bit PCM, got ${info.bitsPerSample}-bit.`,
      { code: 'WAV_FORMAT_MISMATCH' }
    );
  }
}

/** Validates that current segment format matches baseline sample rate and channels. */
export function assertMatchingWaveFormats(base, current, index) {
  assertPcmFormat(current, index);
  if (current.sampleRate !== base.sampleRate) {
    throw new SynthesisError(
      `Segment #${index + 1} has mismatched sample rate: expected ${base.sampleRate} Hz, received ${current.sampleRate} Hz.`,
      { code: 'WAV_FORMAT_MISMATCH' }
    );
  }
  if (current.numChannels !== base.numChannels) {
    throw new SynthesisError(
      `Segment #${index + 1} has mismatched channels: expected ${base.numChannels}, received ${current.numChannels}.`,
      { code: 'WAV_FORMAT_MISMATCH' }
    );
  }
}
