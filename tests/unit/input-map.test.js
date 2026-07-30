import { describe, expect, it } from 'vitest';
import {
  SLICES_PER_BANK,
  bankCount,
  isEditableTarget,
  sliceForKey
} from '../../src/core/input-map.js';

describe('input mapping', () => {
  it('keeps the 23-key bank map', () => {
    expect(SLICES_PER_BANK).toBe(23);
    expect(bankCount(24)).toBe(2);
    expect(sliceForKey('q', 1, 24)).toBe(23);
    expect(sliceForKey('w', 1, 24)).toBe(-1);
  });

  it('recognizes editable targets without blocking the document', () => {
    expect(isEditableTarget({ closest: () => ({}) })).toBe(true);
    expect(isEditableTarget({ closest: () => null })).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });
});
