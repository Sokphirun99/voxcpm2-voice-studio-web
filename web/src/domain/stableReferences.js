/**
 * @fileoverview Pure structural-equality helpers for stabilizing derived record/array references during React renders.
 */

/**
 * Compares two plain data values structurally.
 * Inputs: two values of any plain JSON-like shape.
 * Outputs: true when both values are structurally equivalent.
 * Side effects: none. Failure modes: returns false for differing non-plain object instances (for example Blob).
 * @param {*} left - First value.
 * @param {*} right - Second value.
 * @returns {boolean} True when structurally equal.
 */
export function isStructurallyEqual(left, right) {
  if (Object.is(left, right)) return true;
  if (left === null || right === null) return false;
  if (typeof left !== typeof right) return false;
  if (typeof left !== 'object') return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1) {
      if (!isStructurallyEqual(left[index], right[index])) return false;
    }
    return true;
  }
  if (left instanceof Blob || right instanceof Blob) return false;
  if (left instanceof Date || right instanceof Date) {
    return left instanceof Date && right instanceof Date && left.getTime() === right.getTime();
  }
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) {
    if (!Object.prototype.hasOwnProperty.call(right, key)) return false;
    if (!isStructurallyEqual(left[key], right[key])) return false;
  }
  return true;
}

/**
 * Reuses previous record values when the next record contains structurally equal entries.
 * Inputs: previous record, next record.
 * Outputs: previous record when every entry is unchanged, otherwise a new record with reused equal entries.
 * Side effects: none. Failure modes: returns `next` when either input is not a plain object.
 * @param {Record<string, *>|null|undefined} previous - Previously stabilized record.
 * @param {Record<string, *>|null|undefined} next - Freshly computed record.
 * @returns {Record<string, *>|null|undefined} Stabilized record.
 */
export function stabilizeRecordValues(previous, next) {
  if (!previous || typeof previous !== 'object' || !next || typeof next !== 'object') return next;
  const nextKeys = Object.keys(next);
  const previousKeys = Object.keys(previous);
  const sameKeySet = nextKeys.length === previousKeys.length
    && nextKeys.every(key => Object.prototype.hasOwnProperty.call(previous, key));
  const nextRecord = {};
  let reusedAll = sameKeySet;
  for (const key of nextKeys) {
    const nextValue = next[key];
    if (Object.prototype.hasOwnProperty.call(previous, key) && isStructurallyEqual(previous[key], nextValue)) {
      nextRecord[key] = previous[key];
    } else {
      reusedAll = false;
      nextRecord[key] = nextValue;
    }
  }
  return reusedAll ? previous : nextRecord;
}

/**
 * Reuses unchanged per-segment validation issue arrays and the prior summary when validation output is structurally identical.
 * Inputs: previous validation summary, next validation summary.
 * Outputs: previous summary when unchanged, otherwise a summary with stabilized per-segment arrays.
 * Side effects: none. Failure modes: returns `next` when either input is missing.
 * @param {object|null|undefined} previous - Previous validation summary.
 * @param {object|null|undefined} next - Newly computed validation summary.
 * @returns {object|null|undefined} Stabilized validation summary.
 */
export function stabilizeValidationSummary(previous, next) {
  if (!previous || !next) return next;
  const issuesBySegmentId = stabilizeRecordValues(previous.issuesBySegmentId, next.issuesBySegmentId);
  const summaryUnchanged = next.isValid === previous.isValid
    && next.errorCount === previous.errorCount
    && next.warningCount === previous.warningCount
    && next.totalIssues === previous.totalIssues
    && issuesBySegmentId === previous.issuesBySegmentId;
  if (summaryUnchanged && isStructurallyEqual(previous.issues, next.issues)) return previous;
  if (issuesBySegmentId === next.issuesBySegmentId) return next;
  return Object.freeze({ ...next, issuesBySegmentId: Object.freeze(issuesBySegmentId) });
}
