/**
 * @fileoverview Typed structured error classes for domain validation, synthesis, and storage.
 */

/**
 * Error thrown when user-supplied generation or voice-library inputs fail domain validation.
 */
export class ValidationError extends Error {
  /**
   * Creates a ValidationError.
   * Inputs: human-readable message, field key, optional machine code.
   * Outputs: ValidationError instance.
   * Side effects: none.
   * Failure modes: none.
   * @param {string} message - User-facing validation message.
   * @param {string} field - Associated input field name.
   * @param {string} [code='VALIDATION_ERROR'] - Machine error code.
   */
  constructor(message, field, code = 'VALIDATION_ERROR') {
    super(message);
    this.name = 'ValidationError';
    this.field = field;
    this.code = code;
  }
}

/**
 * Error thrown when speech synthesis or reference upload fails.
 */
export class SynthesisError extends Error {
  /**
   * Creates a SynthesisError.
   * Inputs: human-readable message and metadata `{ code, status, cause }`.
   * Outputs: SynthesisError instance.
   * Side effects: none.
   * Failure modes: none.
   * @param {string} message - User-facing error message free of stack traces.
   * @param {{ code?: string, status?: number, cause?: unknown }} [meta] - Failure metadata.
   */
  constructor(message, meta = {}) {
    super(message, { cause: meta.cause });
    this.name = 'SynthesisError';
    this.code = meta.code || 'SYNTHESIS_FAILED';
    this.status = meta.status;
  }
}

/**
 * Error thrown when an in-flight synthesis request is cancelled by the user.
 */
export class SynthesisCancelledError extends Error {
  /**
   * Creates a SynthesisCancelledError.
   * Inputs: optional cancellation message.
   * Outputs: SynthesisCancelledError instance.
   * Side effects: none.
   * Failure modes: none.
   * @param {string} [message='Generation cancelled.'] - Status notice.
   */
  constructor(message = 'Generation cancelled.') {
    super(message);
    this.name = 'SynthesisCancelledError';
    this.code = 'CANCELLED';
  }
}

/**
 * Error thrown when project or dialogue inputs change while narration is being synthesized.
 */
export class StaleSubtitleInputError extends Error {
  /**
   * Creates a StaleSubtitleInputError.
   * Inputs: none.
   * Outputs: StaleSubtitleInputError instance.
   * Side effects: none.
   * Failure modes: none.
   */
  constructor() {
    super('The project or dialogue changed during narration. The generated result was not attached; generate again.');
    this.name = 'StaleSubtitleInputError';
    this.code = 'STALE_SUBTITLE_INPUT';
  }
}

/**
 * Error thrown when voice library persistence fails.
 */
export class StorageError extends Error {
  /**
   * Creates a StorageError.
   * Inputs: human-readable message and optional underlying cause.
   * Outputs: StorageError instance.
   * Side effects: none.
   * Failure modes: none.
   * @param {string} message - User-facing storage error.
   * @param {unknown} [cause] - Caught cause.
   */
  constructor(message, cause) {
    super(message, { cause });
    this.name = 'StorageError';
    this.code = 'STORAGE_ERROR';
  }
}

/**
 * Error thrown when a revision mismatch or concurrent modification occurs.
 */
export class ConflictError extends Error {
  /**
   * Creates a ConflictError.
   * Inputs: human-readable message and conflict metadata `{ currentRevision, expectedRevision, code }`.
   * Outputs: ConflictError instance.
   * Side effects: none.
   * Failure modes: none.
   * @param {string} [message='Resource revision conflict.'] - User-facing conflict message.
   * @param {{ currentRevision?: number, expectedRevision?: number, code?: string }} [meta] - Conflict metadata.
   */
  constructor(message = 'Resource revision conflict.', meta = {}) {
    super(message);
    this.name = 'ConflictError';
    this.code = meta.code || 'REVISION_CONFLICT';
    this.currentRevision = meta.currentRevision;
    this.expectedRevision = meta.expectedRevision;
  }
}

/**
 * Error thrown when an offline action is attempted without its required model cached locally.
 */
export class OfflineModelMissingError extends Error {
  /**
   * Creates an OfflineModelMissingError.
   * Inputs: metadata object `{ featureId, featureName, modelId, modelName, repo, approxSize, message }`.
   * Outputs: OfflineModelMissingError instance.
   * Side effects: none.
   * Failure modes: none.
   * @param {object} meta - Error metadata.
   */
  constructor({ featureId, featureName, modelId, modelName, repo, approxSize, message } = {}) {
    const defaultMsg = `${modelName || 'Model'} (${repo || 'unknown'}) is not cached locally (~${approxSize || 'unknown'}). A one-time internet connection is required to download this model before working offline.`;
    super(message || defaultMsg);
    this.name = 'OfflineModelMissingError';
    this.code = 'OFFLINE_MODEL_MISSING';
    this.featureId = featureId;
    this.featureName = featureName;
    this.modelId = modelId;
    this.modelName = modelName;
    this.repo = repo;
    this.approxSize = approxSize;
  }
}


