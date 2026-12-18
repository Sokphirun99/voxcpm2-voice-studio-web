/**
 * @fileoverview Pure domain unit tests for structural reference stabilization of derived records and validation summaries.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isStructurallyEqual,
  stabilizeRecordValues,
  stabilizeValidationSummary,
} from '../../src/domain/stableReferences.js';

test('isStructurallyEqual compares plain nested values without equating distinct Blob instances', () => {
  assert.equal(isStructurallyEqual({ a: [1, { b: 'x' }] }, { a: [1, { b: 'x' }] }), true);
  assert.equal(isStructurallyEqual({ a: [1, { b: 'x' }] }, { a: [1, { b: 'y' }] }), false);
  assert.equal(isStructurallyEqual(new Blob(['a']), new Blob(['a'])), false);
});

test('stabilizeRecordValues reuses unchanged entry references and returns the prior record when unchanged', () => {
  const previousIssue = { id: 'c1-missing', severity: 'error' };
  const previous = { c1: [previousIssue], c2: [] };
  const reused = stabilizeRecordValues(previous, { c1: [{ id: 'c1-missing', severity: 'error' }], c2: [] });
  assert.equal(reused, previous);
  assert.equal(reused.c1, previous.c1);

  const nextIssue = { id: 'c1-missing', severity: 'warning' };
  const mixed = stabilizeRecordValues(previous, { c1: [nextIssue], c2: [] });
  assert.notEqual(mixed, previous);
  assert.equal(mixed.c1[0], nextIssue);
  assert.equal(mixed.c2, previous.c2);
});

test('stabilizeValidationSummary reuses unchanged summaries and per-segment issue arrays', () => {
  const issue = { id: 'c2-missing_text', segmentId: 'c2', severity: 'error', metadata: null };
  const previous = Object.freeze({
    isValid: false,
    hasErrors: true,
    hasWarnings: false,
    errorCount: 1,
    warningCount: 0,
    totalIssues: 1,
    issues: Object.freeze([issue]),
    issuesBySegmentId: Object.freeze({ c2: Object.freeze([issue]) }),
  });
  const identicalNext = {
    ...previous,
    issues: Object.freeze([{ ...issue }]),
    issuesBySegmentId: Object.freeze({ c2: Object.freeze([{ ...issue }]) }),
  };
  assert.equal(stabilizeValidationSummary(previous, identicalNext), previous);

  const changedIssue = { ...issue, severity: 'warning' };
  const changedNext = {
    ...previous,
    hasErrors: false,
    hasWarnings: true,
    errorCount: 0,
    warningCount: 1,
    issues: Object.freeze([changedIssue]),
    issuesBySegmentId: Object.freeze({ c2: Object.freeze([changedIssue]) }),
  };
  const stabilized = stabilizeValidationSummary(previous, changedNext);
  assert.notEqual(stabilized, previous);
  assert.equal(stabilized.issuesBySegmentId.c2[0], changedIssue);
  assert.ok(Object.isFrozen(stabilized));
  assert.ok(Object.isFrozen(stabilized.issuesBySegmentId));
});
